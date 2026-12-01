/**
 * The Invoices page (owner only): every invoice the CRM has from FreshBooks (`invoices_cache`, kept up to
 * date by the FreshBooks webhooks and the invoice-history job): the reference (invoice #, client, job,
 * address), whether it's paid, and how late. **No dollar amounts** are returned or shown (Andrea's request,
 * 2026-12-01); amounts stay in FreshBooks and on the job's Proposal & billing tab. Read-only: invoices are created and sent in FreshBooks (SPEC §6.2). RLS: OWNER only.
 */
import { and, desc, eq, gt, ilike, inArray, notInArray, or, sql, type SQL } from "drizzle-orm";
import { schema as s, type Tx } from "@/lib/db";
import { agingBucket, type AgingBucket } from "@/lib/money/reports";

export const INVOICE_VIEWS = ["unpaid", "overdue", "draft", "paid", "all"] as const;
export type InvoiceView = (typeof INVOICE_VIEWS)[number];

const status = sql`lower(coalesce(${s.invoicesCache.status}, ''))`;
const CLOSED = ["draft", "void", "deleted"];
const owed = and(gt(s.invoicesCache.outstanding, "0"), notInArray(status, CLOSED));

export type InvoiceRow = {
  id: string;
  freshbooksInvoiceId: string;
  invoiceNumber: string | null;
  status: string | null;
  /** Paid in full / partly paid / not paid (drafts and voids: null). */
  payment: "paid" | "partial" | "unpaid" | null;
  issuedAt: string | null;
  dueAt: string | null;
  bucket: AgingBucket;
  daysLate: number;
  jobId: string | null;
  jobNumber: string | null;
  address: string | null;
  client: string | null;
  clientHref: string | null;
};

const n = (v: string | null) => (v == null ? 0 : Number(v));

/** Days past due (0 when not yet due). Due date, or issued + payment terms when FreshBooks has no due date. */
export function daysLate(dueAt: string | null, issuedAt: string | null, termsDays: number, asOf: Date) {
  const due = dueAt ? new Date(`${dueAt}T12:00:00Z`) : issuedAt ? new Date(new Date(`${issuedAt}T12:00:00Z`).getTime() + termsDays * 86_400_000) : null;
  return due ? Math.max(0, Math.floor((asOf.getTime() - due.getTime()) / 86_400_000)) : 0;
}

export async function loadInvoices(tx: Tx, opts: { view: InvoiceView; q?: string; now?: Date }) {
  const now = opts.now ?? new Date();
  const [cfg] = await tx.select({ terms: s.settings.invoicePaymentTermsDays }).from(s.settings);
  const terms = cfg?.terms ?? 30;
  const q = opts.q?.trim();
  const search: SQL | undefined = q
    ? or(ilike(s.invoicesCache.invoiceNumber, `%${q}%`), ilike(s.jobs.jobNumber, `%${q}%`), ilike(s.organizations.name, `%${q}%`), ilike(s.contacts.firstName, `%${q}%`), ilike(s.contacts.lastName, `%${q}%`), ilike(s.properties.addressLine, `%${q}%`))
    : undefined;
  const viewWhere: Record<InvoiceView, SQL | undefined> = {
    unpaid: owed,
    overdue: owed, // narrowed to past-due below (due date or issued + terms)
    draft: eq(status, "draft"),
    paid: and(inArray(status, ["paid", "auto-paid", "autopaid"]))!,
    all: notInArray(status, ["deleted"]),
  };
  const rows = await tx
    .select({
      inv: s.invoicesCache,
      jobNumber: s.jobs.jobNumber,
      address: s.properties.addressLine,
      unit: s.properties.unit,
      orgId: s.organizations.id,
      orgName: s.organizations.name,
      contactId: s.contacts.id,
      first: s.contacts.firstName,
      last: s.contacts.lastName,
    })
    .from(s.invoicesCache)
    .leftJoin(s.jobs, eq(s.jobs.id, s.invoicesCache.jobId))
    .leftJoin(s.properties, eq(s.properties.id, s.jobs.propertyId))
    .leftJoin(s.organizations, eq(s.organizations.id, sql`coalesce(${s.invoicesCache.orgId}, ${s.jobs.clientOrgId})`))
    .leftJoin(s.contacts, eq(s.contacts.id, s.jobs.clientContactId))
    .where(and(viewWhere[opts.view], search))
    .orderBy(desc(sql`coalesce(${s.invoicesCache.issuedAt}, ${s.invoicesCache.createdAt}::date)`))
    .limit(1000);

  const list: InvoiceRow[] = rows.map((r) => {
    const late = daysLate(r.inv.dueAt, r.inv.issuedAt, terms, now);
    const person = [r.first, r.last].filter(Boolean).join(" ") || null;
    return {
      id: r.inv.id,
      freshbooksInvoiceId: r.inv.freshbooksInvoiceId,
      invoiceNumber: r.inv.invoiceNumber,
      status: r.inv.status,
      payment: CLOSED.includes((r.inv.status ?? "").toLowerCase()) ? null : n(r.inv.outstanding) <= 0 ? "paid" : n(r.inv.paid) > 0 ? "partial" : "unpaid",
      issuedAt: r.inv.issuedAt,
      dueAt: r.inv.dueAt,
      bucket: agingBucket(r.inv.dueAt, r.inv.issuedAt, terms, now),
      daysLate: late,
      jobId: r.inv.jobId,
      jobNumber: r.jobNumber,
      address: r.address ? `${r.address}${r.unit ? ` #${r.unit}` : ""}` : null,
      client: r.orgName ?? person,
      clientHref: r.orgId ? `/organizations/${r.orgId}` : r.contactId ? `/contacts/${r.contactId}` : null,
    };
  });
  const shown = opts.view === "overdue" ? list.filter((r) => r.daysLate > 0).sort((a, b) => b.daysLate - a.daysLate) : list;

  // Summary counts (independent of the search box). Counts only, no amounts.
  const [t] = await tx
    .select({
      unpaidCount: sql<number>`count(*) filter (where ${owed})::int`,
      drafts: sql<number>`count(*) filter (where ${status} = 'draft')::int`,
      paid30: sql<number>`count(*) filter (where ${status} in ('paid','auto-paid','autopaid') and ${s.invoicesCache.updatedAt} > now() - interval '30 days')::int`,
    })
    .from(s.invoicesCache);
  const owedRows = await tx.select({ dueAt: s.invoicesCache.dueAt, issuedAt: s.invoicesCache.issuedAt }).from(s.invoicesCache).where(owed);
  const overdueCount = owedRows.filter((r) => daysLate(r.dueAt, r.issuedAt, terms, now) > 0).length;

  return {
    rows: shown,
    totals: { unpaidCount: t.unpaidCount, overdueCount, drafts: t.drafts, paid30: t.paid30 },
  };
}
