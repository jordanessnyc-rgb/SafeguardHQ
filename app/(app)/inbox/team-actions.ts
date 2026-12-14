"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { adminDb, schema as s } from "@/lib/db";
import { pushNewNotifications } from "@/lib/push/notify";
import { requireStaff } from "@/lib/auth/session";
import { safeAction, type ActionState } from "@/lib/actions";
import { addInternalNote, assignConversation, teamMembers } from "@/lib/team/inbox";
import { markConversationRead, markConversationUnread, setNeedsReply, setStars, toggleStar } from "@/lib/team/conversations";
import { isChannel } from "@/lib/inbox/channel";
import { composeMessage } from "@/app/(app)/comms/actions";
import { draftGroupReply } from "@/lib/comms/group-reply";
import { approve, sendApproved } from "@/lib/comms/outbound";
import { quoFromEnv } from "@/lib/integrations/quo";

const actorName = (u: { fullName: string | null; email: string }) => u.fullName?.trim() || u.email.split("@")[0];

/** Assigns the message's conversation to a team member ("" = unassign). */
export async function assignConversationAction(activityId: string, _prev: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireStaff();
  const res = await safeAction(async () => {
    const raw = String(form.get("assignee") ?? "");
    const assignee = raw ? z.uuid().parse(raw) : null;
    const since = new Date();
    after(() => pushNewNotifications(adminDb(), { actorId: user.id, since }));
    await user.db(async (tx) => {
      const [a] = await tx.select().from(s.activities).where(eq(s.activities.id, z.uuid().parse(activityId)));
      if (!a) throw new Error("That message no longer exists.");
      const members = await teamMembers(tx);
      if (assignee && !members.some((m) => m.id === assignee)) throw new Error("Pick someone on the team.");
      await assignConversation(tx, { activity: a, assignee, actor: { id: user.id, name: actorName(user) } });
    });
    return { ok: true, message: assignee ? "Assigned." : "Unassigned." };
  });
  revalidatePath("/inbox");
  revalidatePath("/team-chat");
  return res;
}

/** Adds an internal note (never sent) to the message's conversation; @mentions notify teammates. */
export async function addNoteAction(activityId: string, _prev: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireStaff();
  const res = await safeAction(async () => {
    const since = new Date();
    after(() => pushNewNotifications(adminDb(), { actorId: user.id, since }));
    const r = await user.db(async (tx) => {
      const [a] = await tx.select().from(s.activities).where(eq(s.activities.id, z.uuid().parse(activityId)));
      if (!a) throw new Error("That message no longer exists.");
      return addInternalNote(tx, { activity: a, body: String(form.get("body") ?? ""), author: { id: user.id, name: actorName(user) }, members: await teamMembers(tx) });
    });
    return { ok: true, message: r.mentions.length ? `Note added. ${r.mentions.length} teammate${r.mentions.length === 1 ? "" : "s"} notified.` : "Note added." };
  });
  revalidatePath("/inbox");
  return res;
}

// --- Conversation view -------------------------------------------------------------------------

const keySchema = z.string().min(3).max(400).regex(/^[cpdemg]:/);

/** Star / unstar a conversation (personal). */
export async function toggleStarAction(key: string) {
  const user = await requireStaff();
  await user.db((tx) => toggleStar(tx, user.id, keySchema.parse(key)));
  revalidatePath("/inbox");
}

/** "Needs reply" / "No reply needed" on a conversation (shared by the team). */
export async function setNeedsReplyAction(key: string, value: boolean) {
  const user = await requireStaff();
  await user.db((tx) => setNeedsReply(tx, user.id, keySchema.parse(key), value));
  revalidatePath("/inbox");
}

const BULK_OPS = ["read", "unread", "star", "unstar", "needs_reply", "no_reply"] as const;

/**
 * Bulk actions on the checked rows of the conversation list: mark read / unread and star / unstar (personal),
 * Needs reply / No reply needed (shared by the team).
 */
export async function bulkConversationAction(form: FormData) {
  const user = await requireStaff();
  const keys = [...new Set(z.array(keySchema).max(500).parse(form.getAll("key").map(String)))];
  const op = z.enum(BULK_OPS).catch("read").parse(form.get("op"));
  const ch = form.get("ch");
  const channel = isChannel(ch) ? ch : "email";
  if (!keys.length) return;
  await user.db(async (tx) => {
    if (op === "read") await markConversationRead(tx, user.id, keys, channel);
    else if (op === "unread") await markConversationUnread(tx, user.id, keys, channel);
    else if (op === "star" || op === "unstar") await setStars(tx, user.id, keys, op === "star");
    else await setNeedsReply(tx, user.id, keys, op === "needs_reply");
  });
  revalidatePath("/inbox");
}

/**
 * The conversation's message bar: SMS and Email go through the normal compose action (a person is
 * sending, so it's approved and sent at once, same as "Send now"); Internal comment adds a note.
 */
export async function sendInConversationAction(lastActivityId: string, prev: ActionState, form: FormData): Promise<ActionState> {
  if (form.get("channel") === "INTERNAL") {
    const note = new FormData();
    note.set("body", String(form.get("body") ?? ""));
    return addNoteAction(lastActivityId, prev, note);
  }
  if (form.get("group") === "1") return sendGroupText(lastActivityId, form);
  form.set("intent", "send");
  return composeMessage(prev, form);
}

/** Replies to a group text (rules in lib/comms/group-reply.ts), then sends it straight away. */
async function sendGroupText(lastActivityId: string, form: FormData): Promise<ActionState> {
  const user = await requireStaff();
  const res = await safeAction(async () => {
    const draft = await user.db((tx) => draftGroupReply(tx, { activityId: z.uuid().parse(lastActivityId), body: String(form.get("body") ?? "") }));
    // Same as any reply typed here: approved by the person sending, then sent outside the transaction.
    await user.db((tx) => approve(tx, draft.id, user.id));
    const sent = await sendApproved(adminDb(), draft.id, { quo: quoFromEnv(), mail: null });
    return sent.status === "SENT" ? { ok: true, message: "Sent to the group." } : { error: `Not sent: ${sent.error}. It's in the Outbox to retry.` };
  });
  revalidatePath("/inbox");
  revalidatePath("/outbox");
  return res;
}
