import Link from "next/link";
import { ExternalLink } from "lucide-react";
import { EmptyState, PageHeader } from "@/components/page-header";
import { Input } from "@/components/ui/input";
import { buttonVariants } from "@/components/ui/button";
import { requireOwner } from "@/lib/auth/session";
import { invoiceStatus } from "@/lib/labels";
import { INVOICE_VIEWS, loadInvoices, type InvoiceView } from "@/lib/money/invoice-list";
import { cn } from "@/lib/utils";

const VIEW_LABEL: Record<InvoiceView, string> = { unpaid: "Unpaid", overdue: "Overdue", draft: "Drafts", paid: "Paid", all: "All" };
const day = (d: string | null) => (d ? new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" }) : "—");

/** Owner only: every FreshBooks invoice in one list, with what's still owed and how late it is. */
export default async function InvoicesPage({ searchParams }: PageProps<"/invoices">) {
  const user = await requireOwner();
  const sp = await searchParams;
  const view: InvoiceView = INVOICE_VIEWS.find((v) => v === sp.view) ?? "unpaid";
  const q = typeof sp.q === "string" ? sp.q.slice(0, 100) : "";
  const { rows, totals } = await user.db((tx) => loadInvoices(tx, { view, q }));
  const href = (v: InvoiceView) => `/invoices?${new URLSearchParams({ ...(v === "unpaid" ? {} : { view: v }), ...(q ? { q } : {}) })}`.replace(/\?$/, "");
  const tiles = [
    { label: "Not paid yet", value: totals.unpaidCount, sub: "sent, waiting for payment", view: "unpaid" as const },
    { label: "Overdue", value: totals.overdueCount, sub: "past the due date", view: "overdue" as const, warn: totals.overdueCount > 0 },
    { label: "Drafts", value: totals.drafts, sub: "not sent yet", view: "draft" as const },
    { label: "Paid, last 30 days", value: totals.paid30, sub: "invoices", view: "paid" as const },
  ];
  const PAYMENT = { paid: { label: "Paid", cls: "bg-primary/10 text-primary" }, partial: { label: "Partly paid", cls: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300" }, unpaid: { label: "Not paid", cls: "bg-destructive/10 text-destructive" } } as const;

  return (
    <>
      <PageHeader
        title="Invoices"
        description="Every invoice from FreshBooks: who has paid and who hasn't. Amounts aren't shown here; open FreshBooks or the job's Proposal & billing tab for those."
        actions={
          <a href="https://my.freshbooks.com/#/invoices" target="_blank" rel="noreferrer" className={buttonVariants({ variant: "outline" })}>
            Open FreshBooks <ExternalLink />
          </a>
        }
      />
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {tiles.map((t) => (
          <Link key={t.label} href={href(t.view)} className={cn("panel space-y-0.5 p-4 transition-colors hover:ring-primary/30", view === t.view && "ring-2 ring-primary/40")}>
            <div className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{t.label}</div>
            <div className={cn("text-2xl font-semibold tabular-nums", t.warn && "text-destructive")}>{t.value}</div>
            <div className="text-xs text-muted-foreground">{t.sub}</div>
          </Link>
        ))}
      </div>

      <div className="panel overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 border-b p-2.5">
          <nav aria-label="Show" className="flex flex-wrap gap-1">
            {INVOICE_VIEWS.map((v) => (
              <Link key={v} href={href(v)} aria-current={view === v ? "page" : undefined} className={cn("chip h-7 text-xs whitespace-nowrap", view === v && "chip-on")}>
                {VIEW_LABEL[v]}
              </Link>
            ))}
          </nav>
          <form role="search" className="ml-auto w-full sm:w-72">
            {view !== "unpaid" && <input type="hidden" name="view" value={view} />}
            <Input name="q" type="search" defaultValue={q} placeholder="Search invoice #, job #, client or address" aria-label="Search invoices" className="h-8" />
          </form>
        </div>
        {rows.length === 0 ? (
          <EmptyState>{q ? `No invoices match "${q}".` : view === "overdue" ? "Nothing overdue." : view === "draft" ? "No drafts waiting to be sent." : "No invoices here yet."}</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead className="text-left text-xs text-muted-foreground">
                <tr className="border-b">
                  <th className="px-3 py-2 font-medium">Invoice</th>
                  <th className="px-3 py-2 font-medium">Client</th>
                  <th className="px-3 py-2 font-medium">Job</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                  <th className="px-3 py-2 font-medium">Issued</th>
                  <th className="px-3 py-2 font-medium">Due</th>
                  <th className="px-3 py-2 font-medium">Payment</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {rows.map((r) => {
                  const owed = r.payment === "unpaid" || r.payment === "partial";
                  return (
                    <tr key={r.id} className="align-top hover:bg-muted/30">
                      <td className="px-3 py-2 font-medium tabular-nums">#{r.invoiceNumber ?? r.freshbooksInvoiceId}</td>
                      <td className="px-3 py-2">{r.client ? (r.clientHref ? <Link href={r.clientHref} className="hover:underline">{r.client}</Link> : r.client) : <span className="text-muted-foreground">—</span>}</td>
                      <td className="px-3 py-2">
                        {r.jobId ? (
                          <Link href={`/jobs/${r.jobId}?tab=money`} className="font-mono text-xs text-primary hover:underline">{r.jobNumber}</Link>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                        {r.address && <div className="max-w-56 truncate text-xs text-muted-foreground">{r.address}</div>}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">{invoiceStatus(r.status)}</td>
                      <td className="px-3 py-2 whitespace-nowrap tabular-nums">{day(r.issuedAt)}</td>
                      <td className="px-3 py-2 whitespace-nowrap tabular-nums">
                        {day(r.dueAt)}
                        {owed && r.daysLate > 0 && <div className={cn("text-xs font-medium", r.daysLate > 30 ? "text-destructive" : "text-amber-700 dark:text-amber-400")}>{r.daysLate} {r.daysLate === 1 ? "day" : "days"} late</div>}
                      </td>
                      <td className="px-3 py-2">{r.payment ? <span className={cn("rounded px-1.5 py-0.5 text-xs font-medium whitespace-nowrap", PAYMENT[r.payment].cls)}>{PAYMENT[r.payment].label}</span> : <span className="text-muted-foreground">—</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {rows.length >= 1000 && <p className="p-3 text-xs text-muted-foreground">Showing the newest 1,000. Search to narrow it down.</p>}
          </div>
        )}
      </div>
    </>
  );
}
