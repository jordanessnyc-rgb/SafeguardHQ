/**
 * Filing from the To file queue (SPEC §9.1). With `sameSender`, every other message still waiting from the
 * same person / company (same conversation, lib/inbox/conversations.ts) is filed the same way in one go.
 * AIRnyc messages (BLOCKED, sealed or on a case) are never filed in bulk: each one is looked at on its own.
 */
import { and, eq, isNull, ne } from "drizzle-orm";
import { schema as s, type Tx } from "@/lib/db";
import { conversationKeySql, conversationWhere } from "@/lib/inbox/conversations";
import { inboxReviewWhere } from "@/lib/queues";

export async function fileMessage(tx: Tx, id: string, v: { category?: string; jobId?: string; contactId?: string; sameSender?: boolean }): Promise<number> {
  const set = {
    triageStatus: "REVIEWED" as const,
    ...(v.category ? { triageCategory: v.category } : {}),
    ...(v.jobId ? { jobId: v.jobId } : {}),
    ...(v.contactId ? { contactId: v.contactId } : {}),
  };
  // Who it's from, before filing (filing can link a contact, which changes the grouping).
  const [me] = await tx.select({ key: conversationKeySql }).from(s.activities).where(eq(s.activities.id, id));
  if (!me) throw new Error("That message no longer exists.");
  await tx.update(s.activities).set(set).where(eq(s.activities.id, id));
  if (!v.sameSender || me.key.startsWith("m:")) return 1;
  const more = await tx
    .update(s.activities)
    .set(set)
    .where(and(conversationWhere(me.key), inboxReviewWhere, ne(s.activities.triageStatus, "BLOCKED"), eq(s.activities.sensitive, false), isNull(s.activities.airnycCaseId)))
    .returning({ id: s.activities.id });
  return 1 + more.length;
}
