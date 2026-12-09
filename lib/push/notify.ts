/** What gets pushed, and to whom. The wording here is everything a lock screen will show. */
import { and, eq, gte } from "drizzle-orm";
import { schema as s, type Db, type Tx } from "@/lib/db";
import { conversationKey } from "@/lib/inbox/conversations";
import { formatPhone } from "@/lib/phone";
import { sendPush, type PushKind, type PushPayload, type PushTransport } from "./index";

/** Older than this is history being imported, not news. */
const FRESH_MS = 15 * 60_000;
const MISSED = /miss|no.?answer/i;
const clip = (t: string | null | undefined, n: number) => {
  const one = (t ?? "").replace(/\s+/g, " ").trim();
  return one.length > n ? `${one.slice(0, n - 1)}…` : one;
};

/**
 * The notification for one inbound message, or null when it shouldn't notify (outbound, old, an answered
 * call…). AIRnyc / protected messages say only that something arrived: no name, number or text ever
 * leaves the CRM (CLAUDE.md rule 5).
 */
export function inboundPayload(
  a: Pick<typeof s.activities.$inferSelect, "id" | "type" | "direction" | "sensitive" | "airnycCaseId" | "contactId" | "fromAddress" | "toAddress" | "subject" | "body" | "callStatus" | "occurredAt" | "groupKey">,
  contactName: string | null,
  now = new Date(),
): { kind: PushKind; payload: PushPayload; key: string } | null {
  if (a.direction !== "INBOUND") return null;
  if (now.getTime() - a.occurredAt.getTime() > FRESH_MS) return null;
  const phone = a.type === "SMS" || a.type === "CALL";
  if (!phone && a.type !== "EMAIL_IN") return null;
  if (a.type === "CALL" && !MISSED.test(a.callStatus ?? "")) return null;
  const kind: PushKind = phone ? "texts" : "emails";
  const key = conversationKey(a);
  if (a.sensitive || a.airnycCaseId) {
    return { kind, key, payload: { title: "New protected message", body: "AIRnyc. Open the CRM to read it.", url: `/inbox?${phone ? "ch=phone&" : ""}box=inbox&id=${a.id}`, tag: a.id } };
  }
  const from = contactName || (a.fromAddress?.startsWith("+") ? formatPhone(a.fromAddress) : a.fromAddress?.match(/[^<>\s",]+@[^<>\s",]+/)?.[0]) || "Unknown sender";
  const url = `/inbox?ch=${phone ? "phone" : "email"}&c=${encodeURIComponent(key)}`;
  if (a.type === "CALL") return { kind, key, payload: { title: `Missed call from ${from}`, url, tag: a.id } };
  if (a.type === "SMS") return { kind, key, payload: { title: `${a.groupKey ? "Group text" : "Text"} from ${from}`, body: clip(a.body, 140), url, tag: a.id } };
  return { kind, key, payload: { title: `Email from ${from}`, body: clip(a.subject, 140) || "(no subject)", url, tag: a.id } };
}

/**
 * Pushes a just-saved inbound text, missed call or email. Goes to whoever the conversation is assigned
 * to, or to the whole team when nobody is. Call it after the transaction that saved the message.
 */
export async function notifyInbound(db: Db | Tx, activityId: string, transport?: PushTransport | null, now = new Date()) {
  try {
    const [row] = await db
      .select({ a: s.activities, first: s.contacts.firstName, last: s.contacts.lastName })
      .from(s.activities)
      .leftJoin(s.contacts, eq(s.contacts.id, s.activities.contactId))
      .where(eq(s.activities.id, activityId));
    if (!row) return null;
    const built = inboundPayload(row.a, [row.first, row.last].filter(Boolean).join(" ") || null, now);
    if (!built) return null;
    const [assigned] = await db.select({ assignee: s.conversationAssignments.assignee }).from(s.conversationAssignments).where(eq(s.conversationAssignments.conversationKey, built.key));
    const opts = { kind: built.kind, payload: built.payload, userIds: assigned ? [assigned.assignee] : undefined };
    return transport === undefined ? await sendPush(db, opts) : await sendPush(db, opts, transport);
  } catch (e) {
    console.error("[push] notifyInbound", (e as Error).message);
    return null;
  }
}

/**
 * Pushes the in-app notifications (assigned to you, @mentions) that `actorId` created since `since`.
 * Their text was written by a teammate about non-AIRnyc messages (notes on AIRnyc messages are refused).
 */
export async function pushNewNotifications(db: Db | Tx, opts: { actorId: string; since: Date }, transport?: PushTransport | null) {
  try {
    const rows = await db
      .select()
      .from(s.notifications)
      .where(and(eq(s.notifications.actorId, opts.actorId), gte(s.notifications.createdAt, new Date(opts.since.getTime() - 5000))));
    for (const n of rows) {
      const o = { kind: "mentions" as const, userIds: [n.userId], exclude: opts.actorId, payload: { title: n.title, body: clip(n.body, 140) || undefined, url: n.href ?? "/", tag: n.id } };
      if (transport === undefined) await sendPush(db, o);
      else await sendPush(db, o, transport);
    }
    return rows.length;
  } catch (e) {
    console.error("[push] pushNewNotifications", (e as Error).message);
    return 0;
  }
}
