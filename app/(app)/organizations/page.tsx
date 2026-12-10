import Link from "next/link";
import { Search } from "lucide-react";
import { cn } from "@/lib/utils";
import { col } from "@/lib/db/sql";
import { and, asc, count, desc, eq, ilike, isNull, or, sql, type SQL } from "drizzle-orm";
import { buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { FilterForm } from "@/components/filter-form";
import { Pager } from "@/components/pager";
import { EmptyState, PageHeader } from "@/components/page-header";
import { requireStaff } from "@/lib/auth/session";
import { schema as s } from "@/lib/db";
import { BRAND_LABELS, label, ORG_TYPE_LABELS } from "@/lib/labels";
import { listHref, PAGE_SIZE, pageFrom, pageWindow } from "@/lib/list";
import { TagRow } from "@/components/tag-chip";
import { hasTag, listTags, tagParam, tagsForMany } from "@/lib/tags";

export const metadata = { title: "Companies" };

const SORTS = [
  ["name", "Name A–Z"],
  ["jobs", "Most jobs"],
  ["buildings", "Most buildings"],
  ["newest", "Newest added"],
] as const;

export default async function OrganizationsPage({ searchParams }: PageProps<"/organizations">) {
  const user = await requireStaff();
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.trim() : "";
  const sort = SORTS.find(([k]) => k === sp.sort)?.[0] ?? "name";
  const tag = tagParam(sp.tag);
  const type = s.organizations.type.enumValues.find((v) => v === sp.type) ?? "";
  const contacts = sql<number>`(select count(*)::int from ${s.contacts} c where c.org_id = ${col(s.organizations.id)} and c.archived_at is null)`;
  const jobs = sql<number>`(select count(*)::int from ${s.jobs} j where j.client_org_id = ${col(s.organizations.id)} and j.archived_at is null)`;
  const buildings = sql<number>`(select count(distinct r.property_id)::int from ${s.propertyRoles} r where r.org_id = ${col(s.organizations.id)} and r.active)`;
  const where = and(
    isNull(s.organizations.archivedAt),
    q ? or(ilike(s.organizations.name, `%${q}%`), ilike(s.organizations.email, `%${q}%`)) : undefined,
    type ? eq(s.organizations.type, type) : undefined,
    tag ? hasTag("organization", s.organizations.id, tag) : undefined,
  );
  const order: SQL[] =
    sort === "jobs" ? [sql`${jobs} desc`] :
    sort === "buildings" ? [sql`${buildings} desc`] :
    sort === "newest" ? [desc(s.organizations.createdAt)] :
    [];

  const { total, rows, win, allTags, rowTags } = await user.db(async (tx) => {
    const [{ n }] = await tx.select({ n: count() }).from(s.organizations).where(where);
    const win = pageWindow(n, pageFrom(sp.page));
    const rows = await tx
      .select({ id: s.organizations.id, name: s.organizations.name, type: s.organizations.type, brand: s.organizations.brand, contacts, jobs, buildings })
      .from(s.organizations)
      .where(where)
      .orderBy(...order, asc(s.organizations.name), asc(s.organizations.id))
      .limit(PAGE_SIZE)
      .offset(win.offset);
    return { total: n, rows, win, allTags: await listTags(tx), rowTags: await tagsForMany(tx, "organization", rows.map((r) => r.id)) };
  });
  const href = (page: number) => listHref("/organizations", { q, type, tag, sort: sort === "name" ? undefined : sort, page });
  const filtered = Boolean(q || type || tag);

  return (
    <>
      <PageHeader title="Companies" actions={<Link href="/organizations/new" className={buttonVariants()}>New organization</Link>} />
      <FilterForm action="/organizations" className="panel mb-1 flex w-full flex-col items-stretch gap-3 p-3 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input type="search" name="q" defaultValue={q} placeholder="Search name or email" aria-label="Search organizations" className="w-full pl-9" />
        </div>
        <NativeSelect name="type" defaultValue={type} aria-label="Type" className={cn("w-full sm:w-48", type && "border-primary/60 bg-primary/10 text-primary")}>
          <option value="">All types</option>
          {Object.entries(ORG_TYPE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </NativeSelect>
        {allTags.length > 0 && (
          <NativeSelect name="tag" defaultValue={tag ?? ""} aria-label="Filter by tag" className={cn("w-full sm:w-48", tag && "border-primary/60 bg-primary/10 text-primary")}>
            <option value="">Any tag</option>
            {allTags.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </NativeSelect>
        )}
        <NativeSelect name="sort" defaultValue={sort} aria-label="Sort by" className="w-full sm:w-48">
          {SORTS.map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </NativeSelect>
        {filtered && <Link href="/organizations" className="text-sm whitespace-nowrap text-primary underline hover:opacity-80">Clear filters</Link>}
      </FilterForm>
      <Pager total={total} {...win} href={href} noun={total === 1 ? "organization" : "organizations"} />
      {rows.length === 0 ? (
        <EmptyState>{filtered ? "No organizations match." : "No organizations yet."}</EmptyState>
      ) : (
        <div className="panel overflow-hidden p-0">
        <Table>
          <TableHeader className="bg-muted/50">
            <TableRow>
              <TableHead className="pl-4">Name</TableHead>
              <TableHead>Type</TableHead>
              <TableHead className="hidden sm:table-cell">Brand</TableHead>
              <TableHead className="hidden text-right sm:table-cell">Contacts</TableHead>
              <TableHead className="hidden text-right sm:table-cell">Buildings</TableHead>
              <TableHead className="pr-4 text-right">Jobs</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((o) => (
              <TableRow key={o.id} className="relative cursor-pointer even:bg-muted/30 hover:bg-primary/5">
                <TableCell className="pl-4 whitespace-normal">
                  {/* The name link stretches over the whole row. */}
                  <Link className="font-medium after:absolute after:inset-0 hover:underline" href={`/organizations/${o.id}`}>{o.name}</Link>
                  <TagRow tags={rowTags.get(o.id)} className="relative z-10 mt-1 w-fit" />
                </TableCell>
                <TableCell>{label(ORG_TYPE_LABELS, o.type)}</TableCell>
                <TableCell className="hidden sm:table-cell">{label(BRAND_LABELS, o.brand)}</TableCell>
                <TableCell className="hidden text-right tabular-nums sm:table-cell">{o.contacts}</TableCell>
                <TableCell className="hidden text-right tabular-nums sm:table-cell">{o.buildings}</TableCell>
                <TableCell className="pr-4 text-right tabular-nums">{o.jobs}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        </div>
      )}
      <Pager total={total} {...win} href={href} noun="organizations" className="justify-end [&>span:first-child]:hidden" />
    </>
  );
}
