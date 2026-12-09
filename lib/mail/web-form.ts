/**
 * ess-nyc.com contact form by email. The website emails each submission to sales@ess-nyc.com, sent
 * FROM sales@ (so it would otherwise look like an ESS-sent email), with the subject
 * "New Contact Form Submission - <service>" and a body of labelled lines:
 *
 *   NEW CONTACT FORM SUBMISSION
 *   Service: Other
 *   CONTACT INFORMATION
 *   Name: Jane Doe
 *   Email: jane@example.com [jane@example.com]
 *   Phone: 5551234566 [tel:5551234566]
 *   …
 *
 * The IMAP ingest hands those here and they go through the same path as the website's direct POST
 * (lib/marketing/leads.ts acceptWebLead): person + property + Lead job (source WEB_FORM) + task +
 * an Outbox DRAFT acknowledgment (never sent automatically, CLAUDE.md rule 6), plus the "New lead"
 * and "Website contact" tags. Parsing is forgiving; unknown labels are ignored.
 */
import { eq } from "drizzle-orm";
import { schema as s, type Db, type Tx } from "@/lib/db";
import { acceptWebLead, WebLeadSchema, type LeadOutcome } from "@/lib/marketing/leads";
import { addTag, findOrCreateTag } from "@/lib/tags";
import type { TagColor } from "@/lib/tag-style";

type Conn = Db | Tx;
type ServiceCode = (typeof s.serviceCodeEnum.enumValues)[number];

export const WEB_FORM_TAGS: { name: string; color: TagColor }[] = [
  { name: "New lead", color: "amber" },
  { name: "Website contact", color: "green" },
];

const OWN = ["ess-nyc.com", "gasproinspectors.com"];

/** The website's "New Contact Form Submission" email (sent from one of our own addresses). */
export function isWebFormEmail(from: string | null | undefined, subject: string | null | undefined): boolean {
  const host = from?.split("@")[1]?.toLowerCase();
  if (!host || !OWN.includes(host)) return false;
  return /^\s*(?:fw:|fwd:)?\s*new contact form submission\b/i.test(subject ?? "");
}

export type WebFormEmail = { name: string | null; email: string | null; phone: string | null; address: string | null; unit: string | null; service: string | null; message: string | null };

const LABELS = {
  name: ["full name", "name", "your name"],
  email: ["email address", "email", "e-mail"],
  phone: ["phone number", "phone", "telephone", "mobile"],
  address: ["property address", "service address", "street address", "address", "location"],
  unit: ["unit", "apartment", "apt"],
  service: ["service needed", "service requested", "service", "inspection type"],
  message: ["message", "details", "comments", "how can we help", "additional information", "notes"],
} as const;
const ALL_LABELS = Object.values(LABELS).flat();
const SECTION = /^\s*(?:new contact form submission|contact information|property information|message|project details|service details)\s*$/i;

/** "Phone: 555 [tel:555]" → "555"; trims mail-client link echoes and whitespace. */
const clean = (v: string) => v.replace(/\s*\[(?:mailto:|tel:)?[^\]]*\]\s*/g, " ").replace(/\s+/g, " ").trim();

export function parseWebFormEmail(text: string): WebFormEmail {
  const lines = text.replace(/\r/g, "").split("\n");
  const labelRe = new RegExp(`^[ \\t*•-]*(${ALL_LABELS.map((l) => l.replace(/ /g, "\\s+")).join("|")})[ \\t]*[:：][ \\t]*(.*)$`, "i");
  const found: Record<string, string> = {};
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(labelRe);
    if (!m) continue;
    const label = m[1].toLowerCase().replace(/\s+/g, " ");
    const key = (Object.keys(LABELS) as (keyof typeof LABELS)[]).find((k) => (LABELS[k] as readonly string[]).includes(label))!;
    if (found[key] !== undefined) continue;
    let value = m[2];
    // A message runs on until the next labelled line or section heading.
    if (key === "message") {
      const more: string[] = [];
      for (let j = i + 1; j < lines.length && !labelRe.test(lines[j]) && !SECTION.test(lines[j]); j++) more.push(lines[j]);
      value = [value, ...more].join("\n").trim();
    }
    found[key] = key === "message" ? value.replace(/\n{3,}/g, "\n\n").trim() : clean(value);
  }
  const v = (k: keyof typeof LABELS) => (found[k] ? found[k].slice(0, k === "message" ? 4000 : 200) : null);
  return { name: v("name"), email: v("email")?.toLowerCase() ?? null, phone: v("phone"), address: v("address"), unit: v("unit"), service: v("service"), message: v("message") };
}

/** The form's service wording → our service code; null for "Other" / unknown. */
export function webFormService(words: string | null): ServiceCode | null {
  const w = (words ?? "").toLowerCase();
  if (!w || /^other\b/.test(w)) return null;
  if (/clearance/.test(w) && /mold|mould/.test(w)) return "MOLD_CLEAR";
  if (/remediation|work plan/.test(w)) return "MOLD_PLAN";
  if (/mold|mould|mildew/.test(w)) return "MOLD_ASSESS";
  if (/asbestos/.test(w)) return "ASB_SURVEY";
  if (/lead.*water|water.*lead/.test(w)) return "LEAD_WATER";
  if (/dust wipe|lead clearance/.test(w)) return "LEAD_CLEAR";
  if (/ll ?31|local law 31/.test(w)) return "LL31";
  if (/lead/.test(w)) return "LEAD_RA";
  if (/gas|ll ?152|local law 152/.test(w)) return "LL152";
  if (/parapet|ll ?126|local law 126/.test(w)) return "LL126";
  if (/violation|hpd|dob/.test(w)) return "VIOLATION";
  return null;
}

export type WebFormOutcome = LeadOutcome | { status: "unreadable" };

/**
 * Turns an ingested form email (activity already stored) into a lead and files the email under it.
 * An email without a name, or without an email/phone, is left in the inbox for a person.
 */
export async function applyWebFormEmail(conn: Conn, input: { activityId: string; subject: string; text: string; now?: Date }): Promise<WebFormOutcome> {
  const f = parseWebFormEmail(input.text);
  const serviceWords = f.service ?? input.subject.replace(/^.*submission\s*[-–:]\s*/i, "");
  const service = webFormService(serviceWords);
  const parsed = WebLeadSchema.safeParse({
    name: f.name ?? undefined,
    email: f.email ?? undefined,
    phone: f.phone ?? undefined,
    address: f.address ?? undefined,
    unit: f.unit ?? undefined,
    service: service ?? undefined,
    message: [f.message, !service && serviceWords && `Service picked on the website: ${serviceWords}`].filter(Boolean).join("\n\n") || undefined,
  });
  if (!parsed.success) return { status: "unreadable" };

  const out = await acceptWebLead(conn, parsed.data, { now: input.now });
  if (out.contactId) {
    for (const t of WEB_FORM_TAGS) {
      const tag = await findOrCreateTag(conn, t.name, t.color);
      if (out.jobId) await addTag(conn, "job", out.jobId, tag.id);
      await addTag(conn, "contact", out.contactId, tag.id);
    }
  }
  await conn
    .update(s.activities)
    .set({ contactId: out.contactId ?? undefined, jobId: out.jobId ?? undefined, triageStatus: "AUTO", triageCategory: "NEW_LEAD" })
    .where(eq(s.activities.id, input.activityId));
  return out;
}
