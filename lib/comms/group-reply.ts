/**
 * A reply to a group text: one message to everyone in the group, from the line the group is on.
 * Who it goes to comes from the saved conversation, never from what the browser sends. Refused when
 * the group is on the AIRnyc line, when anyone in it is marked do-not-contact, or when it is bigger
 * than Quo allows (10). Creates a DRAFT like every other outbound message (CLAUDE.md rule 6); the
 * caller approves and sends it.
 */
import { and, eq, sql } from "drizzle-orm";
import { schema as s, type Tx } from "@/lib/db";
import { createDraft, type Outbound } from "./outbound";

export const GROUP_TEXT_MAX = 10;

export async function draftGroupReply(tx: Tx, opts: { activityId: string; body: string }): Promise<Outbound> {
  const body = opts.body.trim();
  if (!body) throw new Error("Write a message first.");
  if (body.length > 1600) throw new Error("Texts are limited to 1,600 characters.");
  const [a] = await tx.select().from(s.activities).where(eq(s.activities.id, opts.activityId));
  if (!a?.groupKey || !a.groupParticipants?.length) throw new Error("That isn't a group text.");
  if (a.sensitive || a.airnycCaseId) throw new Error("AIRnyc conversations can't be replied to from here.");
  const people = a.groupParticipants;
  if (people.length > GROUP_TEXT_MAX) throw new Error(`This group has more than ${GROUP_TEXT_MAX} people, which is more than Quo can text at once. Reply in the Quo app.`);
  const [line] = a.channelLine ? await tx.select().from(s.phoneLines).where(eq(s.phoneLines.lineKey, a.channelLine)) : [];
  if (!line) throw new Error("Can't tell which of your lines this group is on. Reply in the Quo app.");
  const blocked = await tx
    .select({ firstName: s.contacts.firstName, lastName: s.contacts.lastName })
    .from(s.contacts)
    .where(and(eq(s.contacts.doNotContact, true), sql`${s.contacts.phones} && ${sql.param(people)}::text[]`));
  if (blocked.length) {
    const names = blocked.map((c) => [c.firstName, c.lastName].filter(Boolean).join(" ") || "Someone").join(", ");
    throw new Error(`${names} in this group ${blocked.length === 1 ? "is" : "are"} marked do-not-contact, so the group can't be texted.`);
  }
  return createDraft(tx, { channel: "SMS", source: "MANUAL", toAddress: people.join(", "), groupKey: a.groupKey, fromLineId: line.id, body, brand: a.brand ?? "ESS", jobId: a.jobId });
}
