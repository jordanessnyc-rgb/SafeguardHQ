"use server";

import { storageDownloader } from "@/lib/supabase/service";

import { aiEnabled } from "@/lib/ai/enabled";
import { revalidatePath } from "next/cache";
import { and, eq, inArray } from "drizzle-orm";
import { fileMessage } from "@/lib/inbox/file";
import { z } from "zod";
import { adminDb, schema as s } from "@/lib/db";
import { requireStaff } from "@/lib/auth/session";
import { formObject, optionalUuid, safeAction, type ActionState } from "@/lib/actions";
import { approve, createDraft, sendApproved } from "@/lib/comms/outbound";
import { revealActivity, type SensitiveContent } from "@/lib/comms/sensitive";
import { hasUnfilledPlaceholder, renderTemplate } from "@/lib/comms/templates";
import { templateVars } from "@/lib/comms/template-vars";
import { quoFromEnv } from "@/lib/integrations/quo";
import { mailSenderFromEnv } from "@/lib/integrations/titan-mail";
import { toE164 } from "@/lib/phone";
import { AI_PLACEHOLDER_RE, draftReply } from "@/lib/ai/draft";

const deps = () => ({ quo: quoFromEnv(), mail: mailSenderFromEnv(), files: storageDownloader() });

export async function renderTemplateFor(key: string, ids: { contactId?: string; jobId?: string }) {
  const user = await requireStaff();
  return user.db(async (tx) => {
    const [tpl] = await tx.select().from(s.messageTemplates).where(eq(s.messageTemplates.key, key));
    if (!tpl) return { text: "", subject: null, missing: [] as string[] };
    const vars = await templateVars(tx, ids);
    return {
      ...renderTemplate(tpl.body, vars, { missing: "placeholder" }),
      subject: tpl.subject ? renderTemplate(tpl.subject, vars, { missing: "placeholder" }).text : null,
    };
  });
}

const composeSchema = z
  .object({
    channel: z.enum(["SMS", "EMAIL"]),
    to: z.string().min(3, "Recipient is required"),
    fromLineId: optionalUuid,
    fromEmail: z.email().optional(),
    subject: z.string().max(300).optional(),
    body: z.string().min(1, "Write a message").max(20_000),
    templateKey: z.string().optional(),
    contactId: optionalUuid,
    jobId: optionalUuid,
    airnycCaseId: optionalUuid,
    inReplyTo: z.string().optional(),
    cc: z
      .string()
      .optional()
      .transform((v) => (v ?? "").split(/[,;\s]+/).map((x) => x.trim().toLowerCase()).filter(Boolean))
      .pipe(z.array(z.email("Check the Cc addresses")).max(10)),
    intent: z.enum(["draft", "send"]),
  })
  .superRefine((v, ctx) => {
    if (v.channel === "SMS" && !toE164(v.to)) ctx.addIssue({ code: "custom", path: ["to"], message: "Not a valid phone number" });
    if (v.channel === "SMS" && !v.fromLineId) ctx.addIssue({ code: "custom", path: ["fromLineId"], message: "Pick a Quo line" });
    if (v.channel === "EMAIL" && !z.email().safeParse(v.to).success) ctx.addIssue({ code: "custom", path: ["to"], message: "Not a valid email" });
  });

/** Staff compose → DRAFT, or DRAFT → approved-by-them → sent ("Send now" is a human approval). */
export async function composeMessage(_prev: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireStaff();
  const res = await safeAction(async () => {
    const v = composeSchema.parse(formObject(form));
    const unfilled = v.intent === "send" && hasUnfilledPlaceholder(`${v.subject ?? ""} ${v.body}`);
    if (unfilled) throw new Error(`Fill in ${unfilled} before sending (or save as a draft).`);
    const containsPricing = form.get("containsPricing") === "on";
    if (containsPricing && user.role !== "OWNER") throw new Error("Only the owner can send messages that include pricing.");
    const attachmentIds = z.array(z.uuid()).max(10).parse(form.getAll("attachmentId").map(String));
    const draft = await user.db(async (tx) => {
      const [job] = v.jobId ? await tx.select({ brand: s.jobs.brand }).from(s.jobs).where(eq(s.jobs.id, v.jobId)) : [];
      // Attachments are the job's own documents (RLS already hides pricing files from VAs).
      const docs = attachmentIds.length && v.channel === "EMAIL" ? await tx.select({ id: s.documents.id, title: s.documents.title, path: s.documents.storagePath }).from(s.documents).where(inArray(s.documents.id, attachmentIds)) : [];
      if (docs.length !== attachmentIds.length) throw new Error("One of the attachments isn't available.");
      const attachments = docs.map((d) => {
        const ext = d.path?.match(/\.([a-z0-9]+)$/i)?.[1];
        const title = d.title?.trim() || "document";
        return { documentId: d.id, name: /\.[a-z0-9]+$/i.test(title) || !ext ? title : `${title}.${ext}` };
      });
      return createDraft(tx, {
        cc: v.channel === "EMAIL" ? v.cc : [],
        attachments,
        channel: v.channel,
        source: v.templateKey ? "TEMPLATE" : "MANUAL",
        templateKey: v.templateKey,
        toAddress: v.channel === "SMS" ? toE164(v.to)! : v.to,
        fromLineId: v.channel === "SMS" ? v.fromLineId : null,
        fromEmail: v.channel === "EMAIL" ? v.fromEmail : null,
        subject: v.channel === "EMAIL" ? (v.subject ?? "") : null,
        body: v.body,
        inReplyTo: v.inReplyTo,
        brand: job?.brand ?? "ESS",
        contactId: v.contactId,
        jobId: v.jobId,
        airnycCaseId: v.airnycCaseId,
        containsPricing,
      });
    });
    if (v.intent === "draft") return { ok: true, message: "Saved to the Outbox for approval." };
    // Approve under the user's RLS (proves they may send it), then send OUTSIDE any transaction —
    // SMTP/Quo can take seconds and must not hold a database transaction open.
    await user.db((tx) => approve(tx, draft.id, user.id));
    const sent = await sendApproved(adminDb(), draft.id, deps());
    return sent.status === "SENT" ? { ok: true, message: "Sent." } : { error: `Not sent: ${sent.error}. It's in the Outbox to retry.` };
  });
  revalidatePath("/outbox");
  const back = formObject(form).revalidate;
  if (back?.startsWith("/")) revalidatePath(back);
  return res;
}

export async function approveAndSend(id: string, _prev: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireStaff();
  const res = await safeAction(async () => {
    const { body, subject } = formObject(form);
    const unfilled = hasUnfilledPlaceholder(`${subject ?? ""} ${body ?? ""}`);
    if (unfilled) throw new Error(`Fill in ${unfilled} before sending.`);
    const [msg] = await user.db((tx) => tx.select({ source: s.outboundMessages.source, body: s.outboundMessages.body, subject: s.outboundMessages.subject }).from(s.outboundMessages).where(eq(s.outboundMessages.id, id)));
    const aiGap = msg?.source === "AI_DRAFT" ? `${subject ?? msg.subject ?? ""} ${body ?? msg.body}`.match(AI_PLACEHOLDER_RE)?.[0] : null;
    if (aiGap) return { error: `The AI draft still has ${aiGap} — fill it in before sending.` };
    await user.db((tx) => approve(tx, id, user.id, { ...(body ? { body } : {}), ...(subject !== undefined ? { subject } : {}) }));
    const sent = await sendApproved(adminDb(), id, deps());
    return sent.status === "SENT" ? { ok: true, message: "Sent." } : { error: `Failed: ${sent.error}` };
  });
  revalidatePath("/outbox");
  return res;
}

export async function discardMessage(id: string) {
  const user = await requireStaff();
  await user.db((tx) =>
    // A failed send can be discarded too, rather than retried.
    tx.update(s.outboundMessages).set({ status: "DISCARDED" }).where(and(eq(s.outboundMessages.id, id), inArray(s.outboundMessages.status, ["DRAFT", "FAILED"]))),
  );
  revalidatePath("/outbox");
}

/** Decrypts a sealed (AIRnyc) activity for display; every call writes an audit_log row. */
export async function revealSensitive(activityId: string): Promise<SensitiveContent> {
  const user = await requireStaff();
  return user.db(async (tx) => {
    const [a] = await tx.select({ id: s.activities.id, sensitiveEnc: s.activities.sensitiveEnc }).from(s.activities).where(eq(s.activities.id, activityId));
    if (!a) return {};
    return revealActivity(tx, user.id, a, "timeline");
  });
}

const reviewSchema = z.object({
  category: z.string().optional(),
  jobId: optionalUuid,
  contactId: optionalUuid,
  // "on" = also file every other message still waiting from the same person / company.
  sameSender: z.string().optional(),
});

/** Review queue decision: confirm/override the category and filing. */
export async function reviewActivity(id: string, _prev: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireStaff();
  const res = await safeAction(async () => {
    const v = reviewSchema.parse(formObject(form));
    const n = await user.db((tx) => fileMessage(tx, id, { category: v.category, jobId: v.jobId, contactId: v.contactId, sameSender: v.sameSender === "on" }));
    return { ok: true, message: n > 1 ? `Filed ${n} messages.` : "Filed." };
  });
  revalidatePath("/inbox");
  return res;
}

/** SPEC §9.2: AI drafts a reply into the Outbox. Prices only when the owner ticks "include quote". */
export async function draftAiReply(activityId: string, _prev: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireStaff();
  const res = await safeAction(async () => {
    if (!aiEnabled()) throw new Error("AI isn't configured (ANTHROPIC_API_KEY).");
    // Visibility check under the user's RLS first, then the privileged connection for logging/audit.
    const [a] = await user.db((tx) => tx.select({ id: s.activities.id }).from(s.activities).where(eq(s.activities.id, activityId)));
    if (!a) throw new Error("Message not found.");
    const role = user.role === "OWNER" ? "OWNER" : "VA";
    const r = await draftReply(adminDb(), activityId, { includePricing: form.get("includePricing") === "on", requesterRole: role, actorId: user.id });
    if (r.status !== "drafted") return { error: r.reason };
    const gaps = r.missingInfo.length ? ` Fill in: ${r.missingInfo.join(", ")}.` : "";
    return { ok: true, message: `Draft saved to the Outbox${r.containsPricing ? " (mentions pricing — owner approval only)" : ""}.${gaps}` };
  });
  revalidatePath("/outbox");
  return res;
}
