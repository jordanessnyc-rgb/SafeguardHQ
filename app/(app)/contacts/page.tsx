import Link from "next/link";
import { MapPin } from "lucide-react";
import { col } from "@/lib/db/sql";
import { and, asc, count, desc, eq, ilike, isNull, or, sql, type SQL } from "drizzle-orm";
import { buttonVariants } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { FilterForm } from "@/components/filter-form";
import { Pager } from "@/components/pager";
import { EmptyState, PageHeader } from "@/components/page-header";
import { requireStaff } from "@/lib/auth/session";
import { schema as s } from "@/lib/db";
import { personName } from "@/lib/labels";
import { listHref, PAGE_SIZE, pageFrom, pageWindow } from "@/lib/list";
import { formatPhone, toE164 } from "@/lib/phone";
import { TagRow } from "@/components/tag-chip";
import { hasTag, listTags, tagParam, tagsForMany } from "@/lib/tags";
import { propertiesForContacts, propertyAddress, type ContactProperty } from "@/lib/contacts/properties";
import { BRAND_LABELS, ORG_TYPE_LABELS, SOURCE_LABELS } from "@/lib/labels";
import { CONTACT_KINDS, hasOpenJobSql, isContactKind, KIND_LABEL, KIND_PLURAL, KIND_STYLE, kindSql, quietSql, type ContactKind } from "@/lib/contacts/kind";
import { cn } from "@/lib/utils";

export const metadata = { title: "People" };

const SORTS = [
  ["name", "Last name A–Z"],
  ["company", "Company"],
  ["jobs", "Most jobs"],
  ["newest", "Newest added"],
] as const;

/** The person's properties under their name: up to two addresses, then "+N more". */
function PropertyLines({ props }: { props: ContactProperty[] | undefined }) {
  if (!props?.length) return null;
  return (
    <span className="mt-0.5 flex flex-col text-xs text-muted-foreground">
      {props.slice(0, 2).map((p) => (
        <Link key={p.id} href={`/properties/${p.id}`} className="flex min-w-0 items-center gap-1 hover:text-foreground hover:underline">
          <MapPin aria-hidden className="size-3 shrink-0" />
          <span className="truncate">{propertyAddress(p)}</span>
        </Link>
      ))}
      {props.length > 2 && <span className="pl-4">+{props.length - 2} more</span>}
    </span>
  );
}

export default async function ContactsPage({ searchParams }: PageProps<"/contacts">) {
  const user = await requireStaff();
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.trim() : "";
  const sort = SORTS.find(([k]) => k === sp.sort)?.[0] ?? "name";
  const tag = tagParam(sp.tag);
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const kind = isContactKind(one("kind")) ? (one("kind") as ContactKind) : undefined;
  const orgType = one("orgType") in ORG_TYPE_LABELS ? one("orgType") : "";
  const brand = one("brand") in BRAND_LABELS ? one("brand") : "";
  const source = one("source") in SOURCE_LABELS ? one("source") : "";
  const open = one("open") === "1";
  const quiet = ["30", "90", "180"].includes(one("quiet")) ? one("quiet") : "";
  const dnc = one("dnc") === "1";
  const phone = toE164(q);
  const jobCount = sql<number>`(select count(*)::int from ${s.jobs} j where j.client_contact_id = ${col(s.contacts.id)} and j.archived_at is null)`;
  const kindExpr = kindSql();
  /** Everything but the type tab (the tabs count within these filters). */
  const base = and(
    isNull(s.contacts.archivedAt),
    q
      ? or(
          ilike(sql`coalesce(${s.contacts.firstName}, '') || ' ' || coalesce(${s.contacts.lastName}, '')`, `%${q}%`),
          sql`exists (select 1 from unnest(${s.contacts.emails}) e where e ilike ${`%${q}%`})`,
          phone ? sql`${phone} = any(${s.contacts.phones})` : undefined,
          ilike(s.organizations.name, `%${q}%`),
        )
      : undefined,
    tag ? hasTag("contact", s.contacts.id, tag) : undefined,
    orgType ? sql`${s.organizations.type} = ${orgType}` : undefined,
    brand ? sql`${s.contacts.brand} = ${brand}` : undefined,
    source ? sql`${s.contacts.source} = ${source}` : undefined,
    open ? hasOpenJobSql() : undefined,
    quiet ? quietSql(Number(quiet)) : undefined,
    dnc ? eq(s.contacts.doNotContact, true) : undefined,
  );
  const where = and(base, kind ? sql`${kindExpr} = ${kind}` : undefined);
  const filtered = Boolean(q || tag || orgType || brand || source || open || quiet || dnc);
  const order: SQL[] =
    sort === "company" ? [sql`${s.organizations.name} asc nulls last`] :
    sort === "jobs" ? [sql`${jobCount} desc`] :
    sort === "newest" ? [desc(s.contacts.createdAt)] :
    [];

  const { total, rows, win, allTags, rowTags, rowProps, tabCounts } = await user.db(async (tx) => {
    const [{ n }] = await tx.select({ n: count() }).from(s.contacts).leftJoin(s.organizations, eq(s.organizations.id, s.contacts.orgId)).where(where);
    const win = pageWindow(n, pageFrom(sp.page));
    const rows = await tx
      .select({ c: s.contacts, orgName: s.organizations.name, jobs: jobCount, kind: kindExpr })
      .from(s.contacts)
      .leftJoin(s.organizations, eq(s.organizations.id, s.contacts.orgId))
      .where(where)
      .orderBy(...order, sql`${s.contacts.lastName} asc nulls last`, asc(s.contacts.firstName), asc(s.contacts.id))
      .limit(PAGE_SIZE)
      .offset(win.offset);
    const tabRows = await tx
      .select({ kind: kindExpr, n: count() })
      .from(s.contacts)
      .leftJoin(s.organizations, eq(s.organizations.id, s.contacts.orgId))
      .where(base)
      .groupBy(sql`1`);
    const tabCounts = new Map(tabRows.map((r) => [r.kind, r.n]));
    return { total: n, rows, win, allTags: await listTags(tx), rowTags: await tagsForMany(tx, "contact", rows.map((r) => r.c.id)), rowProps: await propertiesForContacts(tx, rows.map((r) => r.c.id)), tabCounts };
  });
  const params = { q, tag, orgType, brand, source, open: open ? "1" : undefined, quiet, dnc: dnc ? "1" : undefined, sort: sort === "name" ? undefined : sort };
  const href = (page: number) => listHref("/contacts", { ...params, kind, page });
  const tabHref = (k?: ContactKind) => listHref("/contacts", { ...params, kind: k });
  const allCount = [...tabCounts.values()].reduce((a, b) => a + b, 0);

  return (
    <>
      <PageHeader
        title="People"
        actions={
          <>
            <Link href="/contacts/import" className={buttonVariants({ variant: "outline" })}>Import</Link>
            <a href="/api/contacts/export" className={buttonVariants({ variant: "outline" })}>Export</a>
            <Link href="/contacts/new" className={buttonVariants()}>New contact</Link>
          </>
        }
      />
      <nav aria-label="Contact type" className="mb-3 flex flex-wrap gap-1 border-b">
        {([undefined, ...CONTACT_KINDS] as (ContactKind | undefined)[]).map((k) => {
          const n = k ? (tabCounts.get(k) ?? 0) : allCount;
          const on = kind === k;
          return (
            <Link
              key={k ?? "all"}
              href={tabHref(k)}
              aria-current={on ? "page" : undefined}
              className={cn("-mb-px flex items-center gap-1.5 border-b-2 px-3 py-2 text-sm whitespace-nowrap", on ? "border-primary font-medium text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")}
            >
              {k ? KIND_PLURAL[k] : "All"}
              <span className="rounded-full bg-muted px-1.5 text-xs tabular-nums">{n}</span>
            </Link>
          );
        })}
      </nav>
      <FilterForm action="/contacts" className="mb-1">
        {kind && <input type="hidden" name="kind" value={kind} />}
        <Input type="search" name="q" defaultValue={q} placeholder="Search name, email, phone, or company" aria-label="Search contacts" className="w-full sm:w-72" />
        {allTags.length > 0 && (
          <NativeSelect name="tag" defaultValue={tag ?? ""} aria-label="Filter by tag" className="w-auto">
            <option value="">Any tag</option>
            {allTags.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </NativeSelect>
        )}
        <NativeSelect name="orgType" defaultValue={orgType} aria-label="Company type" className="w-auto">
          <option value="">Any company type</option>
          {Object.entries(ORG_TYPE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </NativeSelect>
        <NativeSelect name="brand" defaultValue={brand} aria-label="Brand" className="w-auto">
          <option value="">ESS + Gas Pro</option>
          {Object.entries(BRAND_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </NativeSelect>
        <NativeSelect name="source" defaultValue={source} aria-label="Came from" className="w-auto">
          <option value="">Any source</option>
          {Object.entries(SOURCE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </NativeSelect>
        <NativeSelect name="quiet" defaultValue={quiet} aria-label="Last contacted" className="w-auto">
          <option value="">Any last contact</option>
          <option value="30">No contact in 30+ days</option>
          <option value="90">No contact in 90+ days</option>
          <option value="180">No contact in 180+ days</option>
        </NativeSelect>
        <label className="flex items-center gap-1.5 text-sm">
          <input type="checkbox" name="open" value="1" defaultChecked={open} className="size-4 accent-primary" /> Has an open job
        </label>
        <label className="flex items-center gap-1.5 text-sm">
          <input type="checkbox" name="dnc" value="1" defaultChecked={dnc} className="size-4 accent-primary" /> Do not contact
        </label>
        <NativeSelect name="sort" defaultValue={sort} aria-label="Sort by" className="w-auto">
          {SORTS.map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </NativeSelect>
        {(filtered || kind) && <Link href="/contacts" className="text-sm text-muted-foreground underline hover:text-foreground">Clear</Link>}
      </FilterForm>
      <Pager total={total} {...win} href={href} noun={total === 1 ? "contact" : "contacts"} />
      {rows.length === 0 ? (
        <EmptyState>{filtered || kind ? "No contacts match." : "No contacts yet."}</EmptyState>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead className="hidden lg:table-cell">Type</TableHead>
              <TableHead className="hidden sm:table-cell">Company</TableHead>
              <TableHead>Phone</TableHead>
              <TableHead className="hidden md:table-cell">Email</TableHead>
              <TableHead className="hidden text-right sm:table-cell">Jobs</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map(({ c, orgName, jobs, kind: k }) => (
              <TableRow key={c.id}>
                <TableCell>
                  <Link className="font-medium hover:underline" href={`/contacts/${c.id}`}>{personName(c)}</Link>
                  {c.doNotContact && <Badge variant="destructive" className="ml-2">Do not contact</Badge>}
                  <PropertyLines props={rowProps.get(c.id)} />
                  <TagRow tags={rowTags.get(c.id)} className="mt-1" />
                </TableCell>
                <TableCell className="hidden lg:table-cell">
                  <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap", KIND_STYLE[k])} title={c.relationship ? "Set by hand" : "Worked out from their jobs and company"}>
                    {KIND_LABEL[k]}
                  </span>
                </TableCell>
                <TableCell className="hidden sm:table-cell">
                  {orgName && c.orgId ? <Link href={`/organizations/${c.orgId}`} className="hover:underline">{orgName}</Link> : "—"}
                </TableCell>
                <TableCell>{c.phones[0] ? <a href={`tel:${c.phones[0]}`}>{formatPhone(c.phones[0])}</a> : "—"}</TableCell>
                <TableCell className="hidden md:table-cell">{c.emails[0] ? <a href={`mailto:${c.emails[0]}`} className="hover:underline">{c.emails[0]}</a> : "—"}</TableCell>
                <TableCell className="hidden text-right tabular-nums sm:table-cell">{jobs}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      <Pager total={total} {...win} href={href} noun="contacts" className="justify-end [&>span:first-child]:hidden" />
    </>
  );
}
