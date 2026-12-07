import Link from "next/link";
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import { Building2, ClipboardList, Settings2, Users } from "lucide-react";
import type { ReactNode } from "react";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState, PageHeader } from "@/components/page-header";
import { TagChip, TagRow } from "@/components/tag-chip";
import { requireStaff } from "@/lib/auth/session";
import { schema as s } from "@/lib/db";
import { label, ORG_TYPE_LABELS, personName, SERVICE_LABELS } from "@/lib/labels";
import { formatPhone } from "@/lib/phone";
import { tagParam, tagsForMany, tagUsage } from "@/lib/tags";
import { cn } from "@/lib/utils";

export const metadata = { title: "Tags" };

/** Rows shown per section; the "See all" link opens the full, filtered list. */
const LIMIT = 100;

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function Section({ icon, title, count, seeAll, children }: { icon: ReactNode; title: string; count: number; seeAll: string; children: ReactNode }) {
  return (
    <Card className="gap-0 py-0">
      <CardHeader className="flex flex-row items-center justify-between gap-2 border-b py-3">
        <CardTitle className="flex items-center gap-2 text-sm [&_svg]:size-4 [&_svg]:text-muted-foreground">
          {icon}
          {title}
          <span className="font-normal text-muted-foreground tabular-nums">{count}</span>
        </CardTitle>
        {count > 0 && (
          <Link href={seeAll} className="text-xs font-medium text-primary hover:underline">
            {count > LIMIT ? `See all ${count}` : "Open as list"}
          </Link>
        )}
      </CardHeader>
      <CardContent className="p-0">{children}</CardContent>
    </Card>
  );
}

const Empty = ({ children }: { children: ReactNode }) => <p className="px-4 py-3 text-sm text-muted-foreground">{children}</p>;

/** Workspaces → Tags: every tag at a glance, and everything carrying the one you pick. */
export default async function TagsPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const user = await requireStaff();
  const picked = tagParam(sp.tag);

  const data = await user.db(async (tx) => {
    const tags = await tagUsage(tx);
    const tag = tags.find((t) => t.id === picked) ?? null;
    if (!tag) return { tags, tag: null, people: [], companies: [], jobs: [], otherTags: new Map() };

    const people = await tx
      .select({ id: s.contacts.id, firstName: s.contacts.firstName, lastName: s.contacts.lastName, emails: s.contacts.emails, phones: s.contacts.phones, orgName: s.organizations.name })
      .from(s.contactTags)
      .innerJoin(s.contacts, eq(s.contacts.id, s.contactTags.contactId))
      .leftJoin(s.organizations, eq(s.organizations.id, s.contacts.orgId))
      .where(and(eq(s.contactTags.tagId, tag.id), isNull(s.contacts.archivedAt)))
      .orderBy(desc(s.contactTags.createdAt))
      .limit(LIMIT);
    const companies = await tx
      .select({ id: s.organizations.id, name: s.organizations.name, type: s.organizations.type })
      .from(s.organizationTags)
      .innerJoin(s.organizations, eq(s.organizations.id, s.organizationTags.orgId))
      .where(and(eq(s.organizationTags.tagId, tag.id), isNull(s.organizations.archivedAt)))
      .orderBy(asc(sql`lower(${s.organizations.name})`))
      .limit(LIMIT);
    const jobs = await tx
      .select({
        id: s.jobs.id,
        jobNumber: s.jobs.jobNumber,
        title: s.jobs.title,
        serviceCode: s.jobs.serviceCode,
        stageName: s.pipelineStages.name,
        address: s.properties.addressLine,
        firstName: s.contacts.firstName,
        lastName: s.contacts.lastName,
      })
      .from(s.jobTags)
      .innerJoin(s.jobs, eq(s.jobs.id, s.jobTags.jobId))
      .leftJoin(s.pipelineStages, and(eq(s.pipelineStages.pipelineKey, s.jobs.pipelineKey), eq(s.pipelineStages.key, s.jobs.stage)))
      .leftJoin(s.properties, eq(s.properties.id, s.jobs.propertyId))
      .leftJoin(s.contacts, eq(s.contacts.id, s.jobs.clientContactId))
      .where(and(eq(s.jobTags.tagId, tag.id), isNull(s.jobs.archivedAt)))
      .orderBy(desc(s.jobs.createdAt))
      .limit(LIMIT);
    // The other tags on the people shown, so related labels (e.g. "Angi" next to "New lead") are visible.
    const otherTags = await tagsForMany(tx, "contact", people.map((p) => p.id));
    return { tags, tag, people, companies, jobs, otherTags };
  });

  const { tags, tag } = data;
  const total = (t: (typeof tags)[number]) => t.contacts + t.organizations + t.jobs;

  return (
    <>
      <PageHeader
        title="Tags"
        description="Every tag in one place. Pick a tag to see all the people, companies and jobs that have it."
        actions={
          <Link href="/settings/tags" className={buttonVariants({ variant: "outline", size: "sm" })}>
            <Settings2 /> Manage tags
          </Link>
        }
      />

      {tags.length === 0 ? (
        <EmptyState>No tags yet. Add one from any person, company or job page, or under Manage tags.</EmptyState>
      ) : (
        <>
          <ul className="mb-6 grid grid-cols-2 gap-2 sm:grid-cols-[repeat(auto-fill,minmax(13rem,1fr))]">
            {tags.map((t) => {
              const active = t.id === tag?.id;
              return (
                <li key={t.id}>
                  <Link
                    href={active ? "/tags" : `/tags?tag=${t.id}`}
                    aria-current={active ? "true" : undefined}
                    className={cn("flex h-full flex-col gap-1.5 rounded-xl border bg-card px-3 py-2.5 shadow-xs transition-colors hover:border-primary/40", active && "border-primary ring-2 ring-primary/20")}
                  >
                    <span className="flex items-center justify-between gap-2">
                      <TagChip tag={t} />
                      <span className="text-xs font-semibold text-muted-foreground tabular-nums">{total(t)}</span>
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {total(t) === 0
                        ? "Not used yet"
                        : [t.contacts && `${t.contacts} ${t.contacts === 1 ? "person" : "people"}`, t.organizations && `${t.organizations} ${t.organizations === 1 ? "company" : "companies"}`, t.jobs && `${t.jobs} ${t.jobs === 1 ? "job" : "jobs"}`].filter(Boolean).join(" · ")}
                    </span>
                    {t.description && <span className="line-clamp-2 text-xs text-muted-foreground/80">{t.description}</span>}
                  </Link>
                </li>
              );
            })}
          </ul>

          {!tag ? (
            <p className="text-sm text-muted-foreground">Pick a tag above to see everything that has it.</p>
          ) : (
            <div className="space-y-4">
              <h2 className="flex items-center gap-2 text-base font-semibold">
                Everything tagged <TagChip tag={tag} />
              </h2>
              <div className="grid gap-4 xl:grid-cols-2">
                <Section icon={<Users />} title="People" count={tag.contacts} seeAll={`/contacts?tag=${tag.id}`}>
                  {data.people.length === 0 ? (
                    <Empty>No people have this tag.</Empty>
                  ) : (
                    <ul className="divide-y">
                      {data.people.map((p) => (
                        <li key={p.id} className="px-4 py-2.5">
                          <Link href={`/contacts/${p.id}`} className="font-medium hover:underline">{personName(p) || "Unnamed contact"}</Link>
                          <p className="truncate text-xs text-muted-foreground">
                            {[p.orgName, p.phones[0] && formatPhone(p.phones[0]), p.emails[0]].filter(Boolean).join(" · ") || "No contact details"}
                          </p>
                          <TagRow tags={(data.otherTags.get(p.id) ?? []).filter((x: { id: string }) => x.id !== tag.id)} className="mt-1 [&>span]:h-5 [&>span]:text-[10px]" />
                        </li>
                      ))}
                    </ul>
                  )}
                </Section>

                <Section icon={<ClipboardList />} title="Jobs" count={tag.jobs} seeAll={`/jobs?view=list&status=all&tag=${tag.id}`}>
                  {data.jobs.length === 0 ? (
                    <Empty>No jobs have this tag.</Empty>
                  ) : (
                    <ul className="divide-y">
                      {data.jobs.map((j) => (
                        <li key={j.id} className="px-4 py-2.5">
                          <div className="flex items-baseline justify-between gap-2">
                            <Link href={`/jobs/${j.id}`} className="min-w-0 truncate font-medium hover:underline">
                              {j.jobNumber} · {j.title || label(SERVICE_LABELS, j.serviceCode)}
                            </Link>
                            {j.stageName && <span className="shrink-0 rounded-full bg-muted px-2 text-[11px] leading-5 font-medium text-muted-foreground">{j.stageName}</span>}
                          </div>
                          <p className="truncate text-xs text-muted-foreground">{[personName(j), j.address].filter(Boolean).join(" · ") || "No client or address yet"}</p>
                        </li>
                      ))}
                    </ul>
                  )}
                </Section>

                <Section icon={<Building2 />} title="Companies" count={tag.organizations} seeAll={`/organizations?tag=${tag.id}`}>
                  {data.companies.length === 0 ? (
                    <Empty>No companies have this tag.</Empty>
                  ) : (
                    <ul className="divide-y">
                      {data.companies.map((o) => (
                        <li key={o.id} className="flex items-baseline justify-between gap-2 px-4 py-2.5">
                          <Link href={`/organizations/${o.id}`} className="min-w-0 truncate font-medium hover:underline">{o.name}</Link>
                          <span className="shrink-0 text-xs text-muted-foreground">{label(ORG_TYPE_LABELS, o.type)}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </Section>
              </div>
            </div>
          )}
        </>
      )}
    </>
  );
}
