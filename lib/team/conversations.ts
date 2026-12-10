/**
 * The conversation view in Messages: one row per person (see conversationKey in ./inbox), a chat-style
 * thread, personal read state (Unread / Recent) and stars. Runs in the viewer's RLS transaction.
 *
 * Unread = inbound messages after the viewer last opened that conversation; a conversation they have
 * never opened counts its inbound messages from the last 7 days, so history isn't all "unread".
 */
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { schema as s, type Tx } from "@/lib/db";
import { col } from "@/lib/db/sql";
import { keySql, notesFor, ownerSql, type InboxView } from "./inbox";
import { conversationWhere } from "@/lib/inbox/conversations";
import { CHANNEL_TYPES, channelTypeSql, readKey, type MsgChannel } from "@/lib/inbox/channel";

export const CONV_TABS = ["unread", "waiting", "all", "recent", "starred", "unknown", "mentions"] as const;
export type ConvTab = (typeof CONV_TABS)[number];

export type ConversationRow = {
  key: string;
  lastAt: Date;
  lastId: string;
  lastType: string;
  lastDirection: string | null;
  lastSubject: string | null;
  snippet: string | null;
  sensitive: boolean;
  contactId: string | null;
  firstName: string | null;
  lastName: string | null;
  address: string | null;
  owner: string | null;
  mine: boolean;
  owned: boolean;
  unread: number;
  starred: boolean;
  lastReadAt: Date | null;
  /** A group text: everyone in it except our own line. Null for an ordinary conversation. */
  group: string[] | null;
  /** Set by hand: true = "Needs reply", false = "No reply needed" (see needsReply). */
  replyFlag: boolean | null;
  replyFlagAt: Date | null;
};

/**
 * Needs a reply: the last thing said in the conversation came from them, not from ESS, unless
 * someone marked it "No reply needed" after that; or someone put it in Needs reply by hand and
 * nothing has been said since (a reply clears it, a new message from them keeps it in).
 */
export function needsReply(r: Pick<ConversationRow, "lastDirection" | "lastAt" | "replyFlag" | "replyFlagAt">): boolean {
  const flagIsNewest = r.replyFlag !== null && r.replyFlagAt !== null && r.replyFlagAt.getTime() >= r.lastAt.getTime();
  if (flagIsNewest) return r.replyFlag!;
  return r.lastDirection === "INBOUND";
}

/** Puts conversations in Needs reply (true) or takes them out (false), for the whole team. */
export async function setNeedsReply(tx: Tx, me: string, key: string | string[], value: boolean): Promise<void> {
  const keys = [...new Set(Array.isArray(key) ? key : [key])];
  if (!keys.length) return;
  const now = new Date();
  await tx
    .insert(s.conversationReplyState)
    .values(keys.map((k) => ({ conversationKey: k, needsReply: value, updatedBy: me, updatedAt: now })))
    .onConflictDoUpdate({ target: s.conversationReplyState.conversationKey, set: { needsReply: value, updatedBy: me, updatedAt: now } });
}

const live = sql`${col(s.activities.archivedAt)} is null and not ${col(s.activities.trashed)}`;

/** The viewer's read marker for each conversation in a channel (newest of the channel's own and a pre-split one). */
const readsCte = (me: string, ch: MsgChannel) => sql`
      select regexp_replace(conversation_key, '#(email|phone)$', '') as conversation_key, max(last_read_at) as last_read_at
      from ${s.conversationReads}
      where user_id = ${me} and (conversation_key like ${`%#${ch}`} or conversation_key !~ '#(email|phone)$')
      group by 1`;

/**
 * Every conversation of the last 180 days in one channel (email, or phone = texts and calls), newest
 * first, up to 500, with the viewer's unread/star state. Only that channel's messages are counted.
 */
export async function listConversations(tx: Tx, opts: { me: string; channel: MsgChannel; q?: string }): Promise<ConversationRow[]> {
  const q = opts.q?.trim();
  const ofChannel = channelTypeSql(opts.channel);
  // Fast path (measured on 40k messages): group first using cheap columns only, then work out whose each
  // conversation is from its assignment and its 3 newest messages (ownerSql is the expensive part).
  const rows = await tx.execute<Record<string, unknown>>(sql`
    with m as (
      select ${col(s.activities.id)} as id, ${col(s.activities.direction)}::text as direction, ${col(s.activities.occurredAt)} as occurred_at, ${keySql} as key
      from ${s.activities}
      where ${ofChannel} and ${live} and ${col(s.activities.occurredAt)} > now() - interval '180 days'
    ), r as (${readsCte(opts.me, opts.channel)}
    ), c as (
      select m.key, max(m.occurred_at) as last_at, (array_agg(m.id order by m.occurred_at desc))[1:3] as recent,
        count(*) filter (where m.direction = 'INBOUND' and m.occurred_at > coalesce(r.last_read_at, now() - interval '7 days'))::int as unread,
        r.last_read_at
      from m left join r on r.conversation_key = m.key
      ${q ? sql`where m.key in (select ${keySql} from ${s.activities} where ${ofChannel}
                  and (${col(s.activities.subject)} ilike ${`%${q}%`} or ${col(s.activities.body)} ilike ${`%${q}%`} or ${col(s.activities.fromAddress)} ilike ${`%${q}%`} or ${col(s.activities.toAddress)} ilike ${`%${q}%`}))
                or m.key in (select 'c:' || ct.id::text from ${s.contacts} ct where coalesce(ct.first_name, '') || ' ' || coalesce(ct.last_name, '') ilike ${`%${q}%`})` : sql``}
      group by m.key, r.last_read_at
      order by max(m.occurred_at) desc
      limit 500
    ), own as (
      select ${col(s.activities.id)} as id, ${ownerSql} as owner
      from ${s.activities}
      where ${col(s.activities.id)} in (select unnest(recent) from c)
    ), co as (
      select c.key,
        coalesce(ca.assignee, (array_agg(own.owner order by ord) filter (where own.owner is not null))[1]) as owner,
        coalesce(ca.assignee = ${opts.me}, bool_or(own.owner = ${opts.me}), false) as mine,
        (ca.assignee is not null or bool_or(own.owner is not null)) as owned
      from c
      cross join lateral unnest(c.recent) with ordinality as u(id, ord)
      left join own on own.id = u.id
      left join ${s.conversationAssignments} ca on ca.conversation_key = c.key
      group by c.key, ca.assignee
    )
    select c.key, c.last_at, c.recent[1] as last_id, co.owner, co.mine, co.owned,
      l.type::text as last_type, l.direction::text as last_direction, l.subject as last_subject, left(l.body, 200) as snippet, l.sensitive,
      l.contact_id, ct.first_name, ct.last_name,
      case when l.direction = 'INBOUND' then l.from_address else l.to_address end as address,
      c.unread, st.created_at is not null as starred, c.last_read_at, l.group_participants,
      rs.needs_reply as reply_flag, rs.updated_at as reply_flag_at
    from c
    join co on co.key = c.key
    join ${s.activities} l on l.id = c.recent[1]
    left join ${s.contacts} ct on ct.id = l.contact_id
    left join ${s.conversationStars} st on st.user_id = ${opts.me} and st.conversation_key = c.key
    left join ${s.conversationReplyState} rs on rs.conversation_key = c.key
    order by c.last_at desc`);
  return rows.rows.map((r) => ({
    key: String(r.key),
    lastAt: new Date(r.last_at as string),
    lastId: String(r.last_id),
    lastType: String(r.last_type),
    lastDirection: (r.last_direction as string | null) ?? null,
    lastSubject: (r.last_subject as string | null) ?? null,
    snippet: (r.snippet as string | null) ?? null,
    sensitive: Boolean(r.sensitive),
    contactId: (r.contact_id as string | null) ?? null,
    firstName: (r.first_name as string | null) ?? null,
    lastName: (r.last_name as string | null) ?? null,
    address: (r.address as string | null) ?? null,
    owner: (r.owner as string | null) ?? null,
    mine: Boolean(r.mine),
    owned: Boolean(r.owned),
    unread: Number(r.unread ?? 0),
    starred: Boolean(r.starred),
    lastReadAt: r.last_read_at ? new Date(r.last_read_at as string) : null,
    group: String(r.key).startsWith("g:") ? ((r.group_participants as string[] | null) ?? []) : null,
    replyFlag: r.reply_flag === null || r.reply_flag === undefined ? null : Boolean(r.reply_flag),
    replyFlagAt: r.reply_flag_at ? new Date(r.reply_flag_at as string) : null,
  }));
}

/**
 * Applies a scope (Team / My / Unassigned) and a tab (Unread / All / Recent / Starred / Not in CRM / @ Mentions).
 * `tagged` = conversations with a note that @tags the viewer and that they haven't opened since.
 */
export function filterConversations(rows: ConversationRow[], view: InboxView, tab: ConvTab, tagged: Set<string> = new Set()): ConversationRow[] {
  const scoped = rows.filter((r) => (view === "mine" ? r.mine : view === "unassigned" ? !r.owned : true));
  if (tab === "unread") return scoped.filter((r) => r.unread > 0);
  if (tab === "waiting") return scoped.filter(needsReply);
  if (tab === "starred") return scoped.filter((r) => r.starred);
  if (tab === "unknown") return scoped.filter((r) => !r.contactId);
  if (tab === "mentions") return scoped.filter((r) => tagged.has(r.key));
  if (tab === "recent") return scoped.filter((r) => r.lastReadAt).sort((a, b) => b.lastReadAt!.getTime() - a.lastReadAt!.getTime()).slice(0, 50);
  return scoped;
}

export type ThreadItem =
  | { kind: "message"; a: typeof s.activities.$inferSelect }
  | { kind: "note"; id: string; body: string | null; createdAt: Date; authorId: string | null };

/**
 * Unread inbound messages per channel for the viewer (same rule as listConversations: after they last
 * opened that conversation in that channel, or the last 7 days if never). Cheap enough for the menu badge.
 */
export async function unreadByChannel(tx: Tx, me: string): Promise<Record<MsgChannel, number>> {
  const res = await tx.execute<{ email: number; phone: number }>(sql`select ${unreadCountSql(me, "email")} as email, ${unreadCountSql(me, "phone")} as phone`);
  return { email: Number(res.rows[0]?.email ?? 0), phone: Number(res.rows[0]?.phone ?? 0) };
}

/** The unread count for one channel as a scalar subquery, so several counts can share one statement. */
export const unreadCountSql = (me: string, ch: MsgChannel) => sql`(
      with r as (${readsCte(me, ch)})
      select count(*)::int
      from (
        select ${keySql} as key, ${col(s.activities.occurredAt)} as occurred_at
        from ${s.activities}
        where ${channelTypeSql(ch)} and ${live} and ${col(s.activities.direction)} = 'INBOUND' and ${col(s.activities.occurredAt)} > now() - interval '180 days'
      ) m
      left join r on r.conversation_key = m.key
      where m.occurred_at > coalesce(r.last_read_at, now() - interval '7 days'))`;

/** Everything in one conversation in one channel, oldest first: its emails (or its texts and calls) and the team's internal comments on them. */
export async function loadThread(tx: Tx, key: string, channel: MsgChannel): Promise<ThreadItem[]> {
  const messages = await tx
    .select()
    .from(s.activities)
    .where(and(inArray(s.activities.type, [...CHANNEL_TYPES[channel]]), conversationWhere(key), eq(s.activities.trashed, false)))
    .orderBy(asc(s.activities.occurredAt))
    .limit(300);
  const notes = await notesFor(tx, key, messages.map((m) => m.id));
  const items: ThreadItem[] = [
    ...messages.map((a) => ({ kind: "message" as const, a })),
    ...notes.map((n) => ({ kind: "note" as const, id: n.id, body: n.body, createdAt: n.createdAt, authorId: n.authorId })),
  ];
  return items.sort((x, y) => (x.kind === "message" ? x.a.occurredAt : x.createdAt).getTime() - (y.kind === "message" ? y.a.occurredAt : y.createdAt).getTime());
}

/** Marks conversations read for the viewer in one channel only (see readKey). */
export async function markConversationRead(tx: Tx, me: string, keys: string[], channel: MsgChannel) {
  if (!keys.length) return;
  const now = new Date();
  await tx
    .insert(s.conversationReads)
    .values(keys.map((k) => ({ userId: me, conversationKey: readKey(k, channel), lastReadAt: now })))
    .onConflictDoUpdate({ target: [s.conversationReads.userId, s.conversationReads.conversationKey], set: { lastReadAt: now } });
}

/**
 * Marks conversations unread again for the viewer in one channel: the read marker goes back to just before
 * each one's newest incoming message, so that message counts as unread. (A conversation with no incoming
 * message in the channel has nothing to be unread and is left as it is.)
 */
export async function markConversationUnread(tx: Tx, me: string, keys: string[], channel: MsgChannel) {
  if (!keys.length) return;
  const res = await tx.execute<{ key: string; last_in: string }>(sql`
    select ${keySql} as key, max(${col(s.activities.occurredAt)}) as last_in
    from ${s.activities}
    where ${channelTypeSql(channel)} and ${col(s.activities.direction)} = 'INBOUND' and ${keySql} in ${sql`(${sql.join(keys.map((k) => sql`${k}`), sql`, `)})`}
    group by 1`);
  const rows = res.rows.map((r) => ({ key: String(r.key), at: new Date(new Date(r.last_in).getTime() - 1000) }));
  if (!rows.length) return;
  // The older shared marker (no channel suffix) also counts as "read", so it goes too.
  await tx.delete(s.conversationReads).where(and(eq(s.conversationReads.userId, me), inArray(s.conversationReads.conversationKey, rows.map((r) => r.key))));
  await tx
    .insert(s.conversationReads)
    .values(rows.map((r) => ({ userId: me, conversationKey: readKey(r.key, channel), lastReadAt: r.at })))
    .onConflictDoUpdate({ target: [s.conversationReads.userId, s.conversationReads.conversationKey], set: { lastReadAt: sql`excluded.last_read_at` } });
}

/** Stars (true) or unstars (false) several conversations for the viewer. */
export async function setStars(tx: Tx, me: string, keys: string[], on: boolean) {
  if (!keys.length) return;
  if (on) await tx.insert(s.conversationStars).values(keys.map((k) => ({ userId: me, conversationKey: k }))).onConflictDoNothing();
  else await tx.delete(s.conversationStars).where(and(eq(s.conversationStars.userId, me), inArray(s.conversationStars.conversationKey, keys)));
}

/** Stars or unstars a conversation for the viewer. Returns the new state. */
export async function toggleStar(tx: Tx, me: string, key: string): Promise<boolean> {
  const removed = await tx
    .delete(s.conversationStars)
    .where(and(eq(s.conversationStars.userId, me), eq(s.conversationStars.conversationKey, key)))
    .returning();
  if (removed.length) return false;
  await tx.insert(s.conversationStars).values({ userId: me, conversationKey: key }).onConflictDoNothing();
  return true;
}
