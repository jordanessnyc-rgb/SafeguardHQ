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

/** Which messages have a note that @tags this person (`unseen`: not opened by them since). */
export type Tagged = { all: string[]; unseen: string[] };

/**
 * Loads the @tags for one person in a single small query (notes are few). The page then filters messages by
 * this list. (Checking "is there a note tagging me?" inside the message query made the database search all
 * notes again for every message, which took minutes on a real mailbox.)
 */
export async function loadTagged(tx: Tx, userId: string): Promise<Tagged> {
  check(userId, []);
  const rows = await tx
    .select({ id: sql<string>`${raw}->>'aboutActivityId'`, seen: sql<boolean>`coalesce(${raw}->'readBy', '{}'::jsonb) ? ${userId}` })
    .from(s.activities)
    .where(and(eq(s.activities.type, "NOTE"), sql`${raw} ? 'aboutActivityId'`, sql`coalesce(${raw}->'mentions', '[]'::jsonb) ? ${userId}`));
  const ok = rows.filter((r) => uuid.test(r.id));
  return { all: [...new Set(ok.map((r) => r.id))], unseen: [...new Set(ok.filter((r) => !r.seen).map((r) => r.id))] };
}

/** "This message is one of these" as a yes/no column or filter (false for an empty list). */
export const amongIds = (ids: string[]): SQL<boolean> => (ids.length ? sql<boolean>`${inArray(s.activities.id, ids)}` : sql<boolean>`false`);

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

export function showWhere(show: Show, userId: string, tagged: Tagged = { all: [], unseen: [] }): SQL | undefined {
  if (show === "mentions") return amongIds(tagged.all);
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
