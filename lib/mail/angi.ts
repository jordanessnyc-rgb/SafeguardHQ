/**
 * Angi leads by email. Angi (Angie's List / HomeAdvisor) sends a "Job Request from an Angi customer"
 * email for each opportunity. The IMAP ingest hands those here, and they become a Lead-stage job
 * (source ANGI) with the customer as a contact when the email names them, the "New lead" and "Angi"
 * tags, and a task to answer on Angi before the request expires. Nothing is sent to the customer
 * (CLAUDE.md rule 6): accepting the lead, and any fee, stays a person's call in Angi.
 *
 * Angi's email layout isn't documented and changes, so parsing is deliberately forgiving: labelled
 * lines ("Name:", "Phone:", "Location:", …) are read when present, and the request still becomes a
 * job with the link to the opportunity when they aren't.
 */
import { and, eq, isNull, sql } from "drizzle-orm";
import { schema as s, type Db, type Tx } from "@/lib/db";
import { findContactByEmail, findContactByPhone } from "@/lib/comms/contacts";
import { toE164 } from "@/lib/phone";
import { addTag, findOrCreateTag } from "@/lib/tags";
import type { TagColor } from "@/lib/tag-style";

type Conn = Db | Tx;
type ServiceCode = (typeof s.serviceCodeEnum.enumValues)[number];

/** Tags put on every Angi lead (job and person). Found by name, created the first time. */
export const ANGI_TAGS: { name: string; color: TagColor }[] = [
  { name: "New lead", color: "amber" },
  { name: "Angi", color: "red" },
];

const ANGI_DOMAINS = ["angi.com", "angieslist.com", "homeadvisor.com"];
const isAngiDomain = (host: string) => ANGI_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`));

/** An email from Angi about a new job request / lead (not their invoices, reviews or newsletters). */
export function isAngiLead(from: string | null | undefined, subject: string | null | undefined): boolean {
  const host = from?.split("@")[1]?.toLowerCase();
  if (!host || !isAngiDomain(host)) return false;
  const subj = (subject ?? "").toLowerCase();
  if (/invoice|receipt|statement|payment|review|password|newsletter/.test(subj)) return false;
  return /job request|new lead|lead from|opportunit|new request|customer request|wants a quote|looking for a pro/.test(subj);
}

export type AngiLead = {
  /** Angi's id for the opportunity (from the link), so reminders about the same request don't duplicate it. */
  opportunityId: string | null;
  url: string | null;
  name: string | null;
  phone: string | null;
  email: string | null;
  location: string | null;
  service: string | null;
  details: string | null;
};

/** Value of the first "Label: value" line whose label is one of `labels` (case-insensitive). */
function labelled(text: string, labels: string[]): string | null {
  const re = new RegExp(`^[ \\t*•-]*(?:${labels.join("|")})[ \\t]*[:：][ \\t]*(.+)$`, "im");
  const v = text.match(re)?.[1]?.replace(/\s+/g, " ").trim();
  return v && v.length <= 300 ? v : null;
}

/** Links to Angi's pro site in the email (HTML hrefs first, then bare URLs in the text). */
function angiLinks(text: string, html: string): string[] {
  const urls = [...html.matchAll(/href\s*=\s*["']([^"']+)["']/gi)].map((m) => m[1].replace(/&amp;/g, "&"));
  urls.push(...(text.match(/https?:\/\/[^\s<>"'\]\)]+/g) ?? []));
  return urls.filter((u) => {
    try {
      return isAngiDomain(new URL(u).hostname.toLowerCase());
    } catch {
      return false;
    }
  });
}

export function parseAngiLead(subject: string, text: string, html = ""): AngiLead {
  const links = angiLinks(text, html);
  const url = links.find((u) => /sroid=|opportunit|\/leads?\b|\/lead\//i.test(u)) ?? null;
  let opportunityId: string | null = null;
  if (url) {
    const u = new URL(url);
    opportunityId = u.searchParams.get("sroid") ?? u.searchParams.get("srId") ?? u.searchParams.get("leadId") ?? u.pathname.match(/\/(?:opportunities|leads?)\/(\d{5,})/i)?.[1] ?? null;
  }
  opportunityId ??= `${subject}\n${text}`.match(/(?:request|lead|opportunity|sr)\s*(?:id|#|number)\s*[:#]?\s*(\d{5,})/i)?.[1] ?? null;

  const phoneRaw = labelled(text, ["phone", "phone number", "cell", "mobile", "customer phone"]);
  const emailRaw = labelled(text, ["email", "e-mail", "email address", "customer email"])?.match(/[^\s<>"']+@[^\s<>"']+\.[a-z]{2,}/i)?.[0]?.toLowerCase() ?? null;
  const email = emailRaw && !isAngiDomain(emailRaw.split("@")[1]) ? emailRaw : null;
  const name = labelled(text, ["customer name", "customer", "name", "homeowner", "contact name", "contact"]);
  return {
    opportunityId,
    url,
    name: name && !/@|\d{3}/.test(name) ? name.slice(0, 120) : null,
    phone: toE164(phoneRaw),
    email,
    location: labelled(text, ["job location", "project location", "location", "address", "service address", "zip code", "zip", "city"]),
    service: labelled(text, ["service requested", "service", "task", "project", "job type", "category", "request"]),
    details: labelled(text, ["details", "description", "project details", "comments", "message", "notes"]),
  };
}

/** Best guess at the ESS service from Angi's wording; mold assessment when nothing matches. */
export function serviceFor(words: string | null): { code: ServiceCode; confident: boolean } {
  const w = (words ?? "").toLowerCase();
  if (/mold|mould|mildew/.test(w)) return { code: "MOLD_ASSESS", confident: true };
  if (/asbestos/.test(w)) return { code: "ASB_SURVEY", confident: true };
  if (/lead.*water|water.*lead/.test(w)) return { code: "LEAD_WATER", confident: true };
  if (/lead|paint test/.test(w)) return { code: "LEAD_RA", confident: true };
  if (/gas pip|gas line|ll ?152/.test(w)) return { code: "LL152", confident: true };
  if (/parapet|facade|façade|ll ?126/.test(w)) return { code: "LL126", confident: true };
  return { code: "MOLD_ASSESS", confident: false };
}

const marker = (id: string) => `Angi opportunity #${id}`;

export type AngiOutcome = { jobId: string; contactId: string | null; created: boolean };

/**
 * Turns an ingested Angi email (activity already stored) into a lead: job + person + tags + task,
 * and links the email to them. A second email about the same opportunity (Angi's "expires soon"
 * reminder, or the customer details after accepting) updates the same job instead of adding one.
 */
export async function applyAngiLead(
  conn: Conn,
  input: { activityId: string; subject: string; text: string; html?: string; now?: Date },
): Promise<AngiOutcome> {
  const tx = conn as Tx;
  const now = input.now ?? new Date();
  const lead = parseAngiLead(input.subject, input.text, input.html ?? "");

  const [existing] = lead.opportunityId
    ? await tx
        .select({ id: s.jobs.id, contactId: s.jobs.clientContactId })
        .from(s.jobs)
        .where(and(eq(s.jobs.source, "ANGI"), isNull(s.jobs.archivedAt), sql`position(${marker(lead.opportunityId)} in coalesce(${s.jobs.notes}, '')) > 0`))
        .limit(1)
    : [];

  // --- the person: the job's, else matched by email/phone, else new when the email names them --------
  let contact: typeof s.contacts.$inferSelect | null = null;
  if (existing?.contactId) [contact] = await tx.select().from(s.contacts).where(eq(s.contacts.id, existing.contactId));
  contact ??= (await findContactByEmail(tx, lead.email)) ?? (await findContactByPhone(tx, lead.phone)) ?? null;
  if (!contact && (lead.name || lead.email || lead.phone)) {
    const [first, ...rest] = (lead.name ?? "Angi customer").split(/\s+/);
    [contact] = await tx
      .insert(s.contacts)
      .values({ firstName: first, lastName: rest.join(" ") || null, emails: lead.email ? [lead.email] : [], phones: lead.phone ? [lead.phone] : [], source: "ANGI" })
      .returning();
  } else if (contact) {
    const fill: Partial<typeof s.contacts.$inferInsert> = {};
    if (lead.email && !contact.emails.map((e) => e.toLowerCase()).includes(lead.email)) fill.emails = [...contact.emails, lead.email];
    if (lead.phone && !contact.phones.includes(lead.phone)) fill.phones = [...contact.phones, lead.phone];
    if (Object.keys(fill).length) await tx.update(s.contacts).set(fill).where(eq(s.contacts.id, contact.id));
  }

  // --- the job ---------------------------------------------------------------------------------
  let jobId = existing?.id ?? null;
  const created = !jobId;
  if (!jobId) {
    const svc = serviceFor([lead.service, lead.details, input.subject].filter(Boolean).join(" "));
    const [pipeline] = await tx.select({ key: s.pipelines.key }).from(s.pipelines).where(sql`${svc.code} = any(${s.pipelines.serviceCodes})`).limit(1);
    const title = `Angi: ${lead.service ?? "job request"}${lead.location ? ` — ${lead.location}` : ""}`.slice(0, 200);
    const notes = [
      lead.opportunityId && marker(lead.opportunityId),
      lead.url && `Open on Angi: ${lead.url}`,
      lead.service && `Service: ${lead.service}`,
      lead.location && `Location: ${lead.location}`,
      lead.details && `Details: ${lead.details}`,
      !svc.confident && "Service to confirm (guessed from the Angi request).",
    ].filter(Boolean);
    [{ id: jobId }] = await tx
      .insert(s.jobs)
      .values({ serviceCode: svc.code, pipelineKey: pipeline?.key ?? "INSPECTION", stage: "LEAD", source: "ANGI", clientContactId: contact?.id ?? null, title, notes: notes.join("\n") })
      .returning({ id: s.jobs.id });
    await tx.insert(s.tasks).values({
      title: `Angi job request — respond on Angi before it expires${lead.name ? ` (${lead.name})` : ""}`.slice(0, 300),
      description: [lead.url && `Open the request: ${lead.url}`, "Accepting an Angi lead can cost a fee — check before accepting."].filter(Boolean).join("\n"),
      source: "SYSTEM_RULE",
      contactId: contact?.id ?? null,
      jobId,
      dueAt: new Date(now.getTime() + 3600_000),
    });
  } else if (contact && !existing?.contactId) {
    await tx.update(s.jobs).set({ clientContactId: contact.id }).where(eq(s.jobs.id, jobId));
  }

  // --- tags ------------------------------------------------------------------------------------
  for (const t of ANGI_TAGS) {
    const tag = await findOrCreateTag(tx, t.name, t.color);
    await addTag(tx, "job", jobId, tag.id);
    if (contact) await addTag(tx, "contact", contact.id, tag.id);
  }

  // The email itself: filed under the person and job, and handled (no AI triage / second lead task).
  await tx
    .update(s.activities)
    .set({ contactId: contact?.id ?? undefined, jobId, triageStatus: "AUTO", triageCategory: "NEW_LEAD" })
    .where(eq(s.activities.id, input.activityId));

  return { jobId, contactId: contact?.id ?? null, created };
}
