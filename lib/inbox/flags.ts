/**
 * Per-person "read" and "starred" marks on messages, kept inside `activities.raw` (no new table):
 *   raw.readBy    = { "<user id>": "<when they opened it>" }
 *   raw.starredBy = { "<user id>": "<when they starred it>" }
 * Each person has their own marks. Writes are single SQL statements that only touch these keys, so
 * they never overwrite the rest of `raw`; code that rewrites `raw` (archive, worker) spreads the old
 * object and keeps them.
 */
import { and, eq, inArray, sql, type SQL } from "drizzle-orm";
import { schema as s, type Tx } from "@/lib/db";

export const SHOW = ["all", "unread", "read", "starred", "unknown", "mentions"] as const;
export type Show = (typeof SHOW)[number];

/** Incoming messages older than this count as read for someone who never opened them. */
export const UNREAD_WINDOW_DAYS = 14;

const raw = sql`coalesce(${s.activities.raw}, '{}'::jsonb)`;

export const isStarred = (userId: string): SQL<boolean> => sql<boolean>`coalesce(${raw}->'starredBy', '{}'::jsonb) ? ${userId}`;

/** Unread for this person: incoming, recent, and not opened by them. Sent messages are never unread. */
export const isUnread = (userId: string): SQL<boolean> =>
  sql<boolean>`(${s.activities.direction} = 'INBOUND' and ${s.activities.occurredAt} > now() - make_interval(days => ${UNREAD_WINDOW_DAYS}) and not (coalesce(${raw}->'readBy', '{}'::jsonb) ? ${userId}))`;

/** Notes about this message that @tag this person; `unseen` = they haven't opened the message since. */
const taggedNote = (userId: string, unseen: boolean) =>
  sql`exists (select 1 from activities n where n.type = 'NOTE' and coalesce(n.raw, '{}'::jsonb)->>'aboutActivityId' = ${s.activities.id}::text and coalesce(n.raw->'mentions', '[]'::jsonb) ? ${userId}${unseen ? sql` and not (coalesce(n.raw->'readBy', '{}'::jsonb) ? ${userId})` : sql``})`;
export const mentionsMe = (userId: string): SQL<boolean> => sql<boolean>`${taggedNote(userId, false)}`;
export const unseenMention = (userId: string): SQL<boolean> => sql<boolean>`${taggedNote(userId, true)}`;

/** Marks the notes on these messages that tag this person as seen by them. */
export async function markMentionsSeen(tx: Tx, userId: string, messageIds: string[]) {
  check(userId, messageIds);
  if (!messageIds.length) return;
  const notes = await tx
    .select({ id: s.activities.id })
    .from(s.activities)
    .where(and(eq(s.activities.type, "NOTE"), inArray(sql`${raw}->>'aboutActivityId'`, messageIds), sql`coalesce(${raw}->'mentions', '[]'::jsonb) ? ${userId}`));
  await setRead(tx, userId, notes.map((n) => n.id), true);
}

export function showWhere(show: Show, userId: string): SQL | undefined {
  if (show === "mentions") return mentionsMe(userId);
  if (show === "unknown") return sql`${s.activities.contactId} is null`;
  if (show === "unread") return isUnread(userId);
  if (show === "read") return sql`not ${isUnread(userId)}`;
  if (show === "starred") return isStarred(userId);
  return undefined;
}

const uuid = /^[0-9a-f-]{36}$/i;
const check = (userId: string, ids: string[]) => {
  if (!uuid.test(userId) || ids.some((id) => !uuid.test(id))) throw new Error("Bad id.");
};

/** Marks messages read (or unread again) for one person. */
export async function setRead(tx: Tx, userId: string, ids: string[], read: boolean) {
  check(userId, ids);
  if (!ids.length) return;
  await tx
    .update(s.activities)
    .set({
      raw: read
        ? sql`jsonb_set(${raw}, '{readBy}', coalesce(${raw}->'readBy', '{}'::jsonb) || jsonb_build_object(${userId}::text, now()))`
        : sql`${raw} #- array['readBy', ${userId}::text]`,
    })
    .where(and(inArray(s.activities.id, ids), read ? sql`not (coalesce(${raw}->'readBy', '{}'::jsonb) ? ${userId})` : undefined));
}

/** Stars or un-stars one message for one person; returns the new state. */
export async function toggleStar(tx: Tx, userId: string, id: string): Promise<boolean> {
  check(userId, [id]);
  const [row] = await tx.select({ on: isStarred(userId) }).from(s.activities).where(eq(s.activities.id, id));
  if (!row) throw new Error("Message not found.");
  await tx
    .update(s.activities)
    .set({
      raw: row.on
        ? sql`${raw} #- array['starredBy', ${userId}::text]`
        : sql`jsonb_set(${raw}, '{starredBy}', coalesce(${raw}->'starredBy', '{}'::jsonb) || jsonb_build_object(${userId}::text, now()))`,
    })
    .where(eq(s.activities.id, id));
  return !row.on;
}
