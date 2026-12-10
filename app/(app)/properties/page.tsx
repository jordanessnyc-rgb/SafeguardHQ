import Link from "next/link";
import { cn } from "@/lib/utils";
import { Search } from "lucide-react";
import { col } from "@/lib/db/sql";
import { and, asc, count, desc, eq, ilike, isNull, or, sql, type SQL } from "drizzle-orm";
import { buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { NativeSelect } from "@/components/ui/native-select";
import { FilterForm } from "@/components/filter-form";
import { Pager } from "@/components/pager";
import { EmptyState, PageHeader } from "@/components/page-header";
import { requireStaff } from "@/lib/auth/session";
import { schema as s } from "@/lib/db";
import { fmtDate } from "@/lib/labels";
import { listHref, PAGE_SIZE, pageFrom, pageWindow } from "@/lib/list";

export const metadata = { title: "Properties" };

const SORTS = [
  ["address", "Address A–Z"],
  ["recent", "Most recent job"],
  ["jobs", "Most jobs"],
  ["violations", "Most open violations"],
  ["newest", "Newest added"],
] as const;
const SHOW = [
  ["", "All properties"],
  ["unmatched", "Not matched to an NYC building"],
  ["violations", "With open violations"],
  ["nycha", "NYCHA"],
] as const;

export default async function PropertiesPage({ searchParams }: PageProps<"/properties">) {
  const user = await requireStaff();
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.trim() : "";
  const sort = SORTS.find(([k]) => k === sp.sort)?.[0] ?? "address";
  const show = SHOW.find(([k]) => k === sp.show)?.[0] ?? "";
  const openCount = sql<number>`(select count(*)::int from ${s.propertyViolations} v where v.property_id = ${col(s.properties.id)} and v.is_open)`;
  const jobCount = sql<number>`(select count(*)::int from ${s.jobs} j where j.property_id = ${col(s.properties.id)} and j.archived_at is null)`;
  const lastJob = sql<Date | null>`(select max(coalesce(j.delivered_at, j.created_at)) from ${s.jobs} j where j.property_id = ${col(s.properties.id)} and j.archived_at is null)`;

  const where = and(
    isNull(s.properties.archivedAt),
    q ? or(ilike(s.properties.addressLine, `%${q}%`), ilike(s.properties.bbl, `${q}%`), ilike(s.properties.ownerName, `%${q}%`), ilike(s.properties.zip, `${q}%`)) : undefined,
    show === "unmatched" ? isNull(s.properties.bbl) : undefined,
    show === "violations" ? sql`${openCount} > 0` : undefined,
    show === "nycha" ? eq(s.properties.isNycha, true) : undefined,
  );
  const order: SQL[] =
    sort === "recent" ? [sql`${lastJob} desc nulls last`] :
    sort === "jobs" ? [sql`${jobCount} desc`] :
    sort === "violations" ? [sql`${openCount} desc`] :
    sort === "newest" ? [desc(s.properties.createdAt)] :
    [];

  const { total, rows, win } = await user.db(async (tx) => {
    const [{ n }] = await tx.select({ n: count() }).from(s.properties).where(where);
    const win = pageWindow(n, pageFrom(sp.page));
    const rows = await tx
      .select({
        id: s.properties.id,
        addressLine: s.properties.addressLine,
        unit: s.properties.unit,
        borough: s.properties.borough,
        bbl: s.properties.bbl,
        isNycha: s.properties.isNycha,
        ownerName: s.properties.ownerName,
        enrichmentStatus: s.properties.enrichmentStatus,
        openViolations: openCount,
        jobs: jobCount,
        lastJob,
      })
      .from(s.properties)
      .where(where)
      // Street name first, then house number as a number: "2 W 3 ST" before "10 W 3 ST", both after "W 2 ST".
      .orderBy(...order, sql`regexp_replace(${s.properties.addressLine}, '^[0-9-]+[A-Z]?[[:space:]]+', '')`, sql`nullif(substring(${s.properties.addressLine} from '^[0-9]+'), '')::int nulls last`, asc(s.properties.addressLine), asc(s.properties.unit), asc(s.properties.id))
      .limit(PAGE_SIZE)
      .offset(win.offset);
    return { total: n, rows, win };
  });
  const href = (page: number) => listHref("/properties", { q, sort: sort === "address" ? undefined : sort, show, page });
  const filtered = Boolean(q || show);

  return (
    <>
      <PageHeader
        title="Properties"
        description="Every job hangs off a property."
        actions={<Link href="/properties/new" className={buttonVariants()}>New property</Link>}
      />
      <FilterForm action="/properties" className="panel mb-3 flex w-full flex-col items-stretch gap-3 p-4 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input type="search" name="q" defaultValue={q} placeholder="Search address, ZIP, BBL, or owner" aria-label="Search properties" className="w-full pl-9" />
        </div>
        <NativeSelect name="show" defaultValue={show} aria-label="Show" className={cn("w-full sm:w-48", show !== SHOW[0][0] && "border-primary/60 bg-primary/10 text-primary")}>
          {SHOW.map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </NativeSelect>
        <NativeSelect name="sort" defaultValue={sort} aria-label="Sort by" className="w-full sm:w-48">
          {SORTS.map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </NativeSelect>
        {filtered && <Link href="/properties" className="text-sm whitespace-nowrap text-primary underline hover:opacity-80">Clear filters</Link>}
      </FilterForm>
      <Pager total={total} {...win} href={href} noun={total === 1 ? "property" : "properties"} />
      {rows.length === 0 ? (
        <EmptyState>{filtered ? "No properties match." : "No properties yet. Create one from an address."}</EmptyState>
      ) : (
        <>
        <div className={cn("hidden gap-x-4 px-4 pb-1 text-xs font-semibold tracking-wider text-muted-foreground uppercase md:grid", "md:grid-cols-[minmax(0,1.3fr)_minmax(0,1.2fr)_minmax(0,0.9fr)_6rem]")}>
          <div>Property</div>
          <div>Owner (city records)</div>
          <div>Jobs</div>
          <div className="text-right">Violations</div>
        </div>
        <ul className="space-y-2">
          {rows.map((p) => (
            <li key={p.id}>
              <Link
                href={`/properties/${p.id}`}
                className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-2 rounded-xl border bg-card px-4 py-3 transition-colors hover:border-primary/40 hover:bg-accent/40 md:grid-cols-[minmax(0,1.3fr)_minmax(0,1.2fr)_minmax(0,0.9fr)_6rem]"
              >
                <div className="min-w-0">
                  <div className="truncate text-base font-semibold">
                    {p.addressLine}
                    {p.unit ? `, #${p.unit}` : ""}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {[p.borough, p.bbl].filter(Boolean).map((x, i) => (i ? <span key={i}> · <span className="font-mono">{x}</span></span> : <span key={i}>{x}</span>))}
                    {p.isNycha && <Badge variant="destructive" className="ml-2">NYCHA</Badge>}
                    {!p.bbl && <Badge variant="outline" className="ml-2">Check address</Badge>}
                  </div>
                </div>
                <div className="order-last min-w-0 md:order-none">
                  <div className="text-xs text-muted-foreground">Owner</div>
                  <div className="truncate text-sm font-medium">{p.ownerName ?? "—"}</div>
                </div>
                <div className="order-last min-w-0 md:order-none">
                  <div className="text-xs text-muted-foreground">{jobsLabel(p.jobs)}</div>
                  <div className="text-sm font-medium">{p.lastJob ? fmtDate(new Date(p.lastJob)) : "—"}</div>
                </div>
                <div className="col-start-2 row-start-1 flex flex-col items-end gap-0.5 md:col-start-auto md:row-auto">
                  <span className={cn("inline-flex min-w-8 justify-center rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums", violationTone(p.openViolations))}>{p.openViolations}</span>
                  <span className="text-xs text-muted-foreground">{p.openViolations === 1 ? "violation" : "violations"}</span>
                </div>
              </Link>
            </li>
          ))}
        </ul>
        </>
      )}
      <Pager total={total} {...win} href={href} noun={total === 1 ? "property" : "properties"} className="justify-end [&>span:first-child]:hidden" />
    </>
  );
}

const jobsLabel = (n: number) => (n === 0 ? "No jobs yet" : n === 1 ? "1 job" : `${n} jobs`);

/** Open violations: none grey, a few amber, 10 or more red. */
function violationTone(n: number) {
  if (n >= 10) return "bg-red-500/15 text-red-700 dark:text-red-300";
  if (n > 0) return "bg-amber-500/15 text-amber-700 dark:text-amber-300";
  return "bg-muted text-muted-foreground";
}
