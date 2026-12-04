import Link from "next/link";
import { and, count, eq, inArray, isNull, ne, notInArray, sql } from "drizzle-orm";
import { Suspense } from "react";
import { Check, Circle, CircleCheck } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { DashboardBox } from "@/components/dashboard-box";
import { PageHeader } from "@/components/page-header";
import { setTaskStatus } from "@/app/(app)/tasks/actions";
import { FEATURES } from "@/lib/features";
import { requireStaff } from "@/lib/auth/session";
import { schema as s } from "@/lib/db";
import { buildNeedsYou, type NeedsItem, type NeedsKind } from "@/lib/dashboard/needs-you";
import { setupChecklist } from "@/lib/dashboard/setup";
import { label, SERVICE_LABELS } from "@/lib/labels";
import { loadPipelines } from "@/lib/pipeline/config";
import { isStale } from "@/lib/pipeline/rules";
import { nyDate, TZ } from "@/lib/time";
import { cn } from "@/lib/utils";
import { agendaTime, buildAgenda, type AgendaItem } from "@/lib/dashboard/agenda";
import { titanCalendarFromEnv } from "@/lib/integrations/titan-calendar";
import { loadExternal } from "@/lib/schedule/external";

const KIND: Record<NeedsKind, { label: string; className: string }> = {
  approve: { label: "Approve", className: "bg-sidebar-accent text-sidebar-primary" },
  file: { label: "File", className: "bg-sidebar-accent text-sidebar-primary" },
  task: { label: "Task", className: "bg-blue-50 text-blue-800 dark:bg-blue-950 dark:text-blue-200" },
  stale: { label: "Stale", className: "bg-amber-50 text-amber-900 dark:bg-amber-950 dark:text-amber-200" },
  lab: { label: "Lab", className: "bg-muted text-foreground" },
  invoice: { label: "Invoice", className: "bg-purple-50 text-purple-900 dark:bg-purple-950 dark:text-purple-200" },
  expiring: { label: "Expiring", className: "bg-amber-50 text-amber-900 dark:bg-amber-950 dark:text-amber-200" },
  compliance: { label: "Compliance", className: "bg-muted text-foreground" },
  bid: { label: "Bid", className: "bg-muted text-foreground" },
};


/** How "Needs your attention" is split into boxes on the Today page. */
const GROUPS: { key: string; title: string; description: string; kinds: NeedsKind[]; ownerOnly?: boolean }[] = [
  { key: "approve", title: "To approve & file", description: "Drafts waiting for your OK and messages to file. Nothing goes to a client until you approve it.", kinds: ["approve", "file"] },
  { key: "tasks", title: "Tasks due", description: "Your open tasks, most urgent first.", kinds: ["task"] },
  { key: "stale", title: "Stale jobs", description: "Jobs sitting in a stage longer than its limit.", kinds: ["stale"] },
  { key: "lab", title: "Lab results", description: "Samples back from the lab, waiting for review.", kinds: ["lab"] },
  { key: "invoice", title: "Unpaid invoices", description: "Invoices that are open or past due.", kinds: ["invoice"], ownerOnly: true },
  { key: "deadlines", title: "Deadlines coming up", description: "Expiring licenses and insurance, compliance cycles coming due, and bids due soon.", kinds: ["expiring", "compliance", "bid"] },
];

function NeedsList({ items }: { items: NeedsItem[] }) {
  return (
    <ul className="divide-y">
      {items.map((n) => (
        <li key={n.key} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 sm:flex-nowrap">
          <span className={cn("shrink-0 rounded px-2 py-0.5 text-center text-[11px] font-semibold sm:w-22", KIND[n.kind].className)}>{KIND[n.kind].label}</span>
          {/* basis-56: on a phone the title keeps the row and the when/action wrap below it. */}
          <Link href={n.href} className="min-w-0 flex-1 basis-56 hover:underline sm:basis-auto">
            <span className="block truncate text-sm font-medium">{n.title}</span>
            {n.meta && <span className="block truncate text-xs text-muted-foreground">{n.meta}</span>}
          </Link>
          {n.when && <span className={cn("ml-auto text-xs whitespace-nowrap sm:ml-0", n.late ? "font-medium text-amber-800 dark:text-amber-300" : "text-muted-foreground")}>{n.when}</span>}
          {n.taskId ? (
            <form action={setTaskStatus.bind(null, n.taskId, "DONE", "/")}>
              <Button type="submit" size="sm" variant="outline" aria-label={`Mark “${n.title}” done`}>
                <Check /> Done
              </Button>
            </form>
          ) : (
            <Link href={n.href} className={buttonVariants({ size: "sm", variant: "outline" })}>{n.action}</Link>
          )}
        </li>
      ))}
    </ul>
  );
}

const AGENDA_KIND = {
  visit: { label: "Visit", className: "bg-sidebar-accent text-sidebar-primary" },
  event: { label: "Event", className: "bg-blue-50 text-blue-800 dark:bg-blue-950 dark:text-blue-200" },
  task: { label: "Task", className: "bg-amber-50 text-amber-900 dark:bg-amber-950 dark:text-amber-200" },
} as const;

/** The agenda once Titan has answered: the same list with the calendar events merged in. */
async function AgendaWithCalendar({ titan, agendaWith }: { titan: ReturnType<typeof loadExternal>; agendaWith: (events: Awaited<ReturnType<typeof loadExternal>>["events"]) => AgendaItem[] }) {
  const t = await titan;
  return (
    <>
      <AgendaList items={agendaWith(t.events)} />
      {t.error && <p className="mt-2 text-xs text-muted-foreground">Calendar events couldn&apos;t load right now ({t.error}).</p>}
    </>
  );
}

/** Today's visits, calendar events and my tasks due today, in time order. */
function AgendaList({ items }: { items: AgendaItem[] }) {
  if (!items.length) return <p className="text-muted-foreground">Nothing on today&apos;s calendar and no tasks due today.</p>;
  return (
    <ul className="divide-y">
      {items.map((it) => (
        <li key={it.key} className="flex items-center gap-3 py-2">
          <span className="w-16 shrink-0 text-xs leading-5 font-medium text-primary tabular-nums">{agendaTime(it.minutes)}</span>
          <span className={cn("w-12 shrink-0 rounded px-1.5 py-0.5 text-center text-[11px] font-semibold", AGENDA_KIND[it.kind].className)}>{AGENDA_KIND[it.kind].label}</span>
          <Link href={it.href} className="min-w-0 flex-1 hover:underline">
            <span className="block truncate font-medium">{it.title}</span>
            {it.meta && <span className="block truncate text-xs text-muted-foreground">{it.meta}</span>}
          </Link>
          {it.taskId && (
            <form action={setTaskStatus.bind(null, it.taskId, "DONE", "/")}>
              <Button type="submit" size="sm" variant="ghost" aria-label={`Mark “${it.title}” done`}>
                <Check /> Done
              </Button>
            </form>
          )}
        </li>
      ))}
    </ul>
  );
}

export default async function Dashboard() {
  const user = await requireStaff();
  const isOwner = user.role === "OWNER";
  const today = nyDate(new Date());
  const d = await user.db(async (tx) => {
    const pipelines = await loadPipelines(tx);
    const terminal = pipelines.flatMap((p) => p.stages.filter((st) => st.isTerminal).map((st) => st.key));
    const openJobs = await tx
      .select({ stage: s.jobs.stage, pipelineKey: s.jobs.pipelineKey, stageEnteredAt: s.jobs.stageEnteredAt })
      .from(s.jobs)
      .where(and(isNull(s.jobs.archivedAt), notInArray(s.jobs.stage, terminal)));
    const [{ openCases }] = await tx
      .select({ openCases: count() })
      .from(s.airnycCases)
      .where(and(isNull(s.airnycCases.archivedAt), notInArray(s.airnycCases.stage, ["PAID", "LOST"])));
    const stops = await tx
      .select({ id: s.jobs.id, jobNumber: s.jobs.jobNumber, serviceCode: s.jobs.serviceCode, scheduledAt: s.jobs.scheduledAt, address: s.properties.addressLine, borough: s.properties.borough })
      .from(s.jobs)
      .leftJoin(s.properties, eq(s.properties.id, s.jobs.propertyId))
      .where(and(isNull(s.jobs.archivedAt), ne(s.jobs.stage, "LOST"), sql`(${s.jobs.scheduledAt} at time zone ${TZ})::date = ${today}::date`))
      .orderBy(s.jobs.scheduledAt);
    // My tasks due today (New York day), for Today's agenda.
    const dueToday = await tx
      .select({ id: s.tasks.id, title: s.tasks.title, dueAt: s.tasks.dueAt, jobId: s.tasks.jobId, jobNumber: s.jobs.jobNumber, first: s.contacts.firstName, last: s.contacts.lastName })
      .from(s.tasks)
      .leftJoin(s.jobs, eq(s.jobs.id, s.tasks.jobId))
      .leftJoin(s.contacts, eq(s.contacts.id, s.tasks.contactId))
      .where(and(isNull(s.tasks.archivedAt), inArray(s.tasks.status, ["OPEN", "IN_PROGRESS"]), eq(s.tasks.assignee, user.id), sql`(${s.tasks.dueAt} at time zone ${TZ})::date = ${today}::date`))
      .orderBy(s.tasks.dueAt)
      .limit(50);
    const [cal] = await tx.select({ hidden: s.settings.calendarHiddenUrls }).from(s.settings);
    const needs = await buildNeedsYou(tx, { userId: user.id, isOwner });
    const setup = isOwner ? await setupChecklist(tx) : [];
    return { pipelines, openJobs, openCases, stops, dueToday, hiddenCalendars: cal?.hidden ?? [], needs, setup };
  });

  // Titan calendar events for today are read live (a Titan outage only hides them). Titan can take
  // seconds to answer, so the page doesn't wait for it: the request starts here, the page is sent with
  // visits and tasks, and the calendar events are added to the list when Titan replies (<Suspense> below).
  const titan = loadExternal(titanCalendarFromEnv(), [today], d.hiddenCalendars);
  const agendaWith = (events: Awaited<typeof titan>["events"]) =>
    buildAgenda({
      visits: d.stops.map((st) => ({ ...st, service: label(SERVICE_LABELS, st.serviceCode) })),
      events,
      tasks: d.dueToday.map((t) => ({ ...t, contactName: [t.first, t.last].filter(Boolean).join(" ") || null })),
    });

  const count_ = (...stages: string[]) => d.openJobs.filter((j) => stages.includes(j.stage)).length;

  // "Pipeline at a glance": the main inspection pipeline's open stages, with stale ones marked.
  const main = d.pipelines.find((p) => p.key !== "AIRNYC");
  const bars = (main?.stages ?? [])
    .filter((st) => !st.isTerminal)
    .map((st) => {
      const jobs = d.openJobs.filter((j) => j.pipelineKey === main!.key && j.stage === st.key);
      return { key: st.key, name: st.name, n: jobs.length, stale: jobs.some((j) => isStale(j.stageEnteredAt, st.staleAfterDays)) };
    });
  const maxBar = Math.max(1, ...bars.map((b) => b.n));

  const hour = Number(new Date().toLocaleString("en-US", { timeZone: TZ, hour: "numeric", hour12: false }));
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const first = user.fullName?.split(" ")[0];

  const setupLeft = d.setup.filter((i) => !i.done).length;
  // needs is already sorted most-urgent first, so each box keeps that order.
  // The Deadlines box only holds compliance and bid reminders; with both switched off it would always be empty.
  const groups = GROUPS.filter((g) => (isOwner || !g.ownerOnly) && (g.key !== "deadlines" || FEATURES.complianceReminders || FEATURES.bids)).map((g) => ({ ...g, items: d.needs.filter((n) => g.kinds.includes(n.kind)) }));

  const tiles = [
    { k: "Open jobs", v: d.openJobs.length, href: "/jobs?view=list", link: "All open jobs" },
    { k: "Leads", v: count_("LEAD", "QUALIFIED"), href: "/jobs?view=list&stage=LEAD,QUALIFIED", link: "Lead + Qualified" },
    { k: "Lab pending", v: count_("LAB_PENDING"), href: "/jobs?view=list&stage=LAB_PENDING", link: "Waiting on the lab" },
    { k: "AIRnyc open", v: d.openCases, href: "/airnyc", link: "Open cases" },
  ];

  return (
    <>
      <PageHeader
        title="Today"
        description={`${greeting}${first ? `, ${first}` : ""} · ${new Date().toLocaleDateString("en-US", { timeZone: TZ, weekday: "long", month: "long", day: "numeric" })}`}
        actions={
          <>
            <Link href="/properties/new" className={buttonVariants({ variant: "outline" })}>New property</Link>
            <Link href="/jobs/new" className={buttonVariants()}>New job</Link>
          </>
        }
      />
      <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
        {setupLeft > 0 && (
          <DashboardBox
            title="Finish setting up"
            count={setupLeft}
            countLabel={`${d.setup.length - setupLeft} of ${d.setup.length} done · ${setupLeft} left`}
            description="This box goes away when everything is set."
            progress={(d.setup.length - setupLeft) / d.setup.length}
            tone="primary"
          >
            <ul className="divide-y">
              {d.setup.map((i) => (
                <li key={i.key} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 sm:flex-nowrap">
                  {i.done ? <CircleCheck className="size-4 shrink-0 text-primary" aria-label="Done" /> : <Circle className="size-4 shrink-0 text-muted-foreground" aria-label="To do" />}
                  <span className={cn("min-w-0 flex-1 basis-56 sm:basis-auto", i.done && "text-muted-foreground line-through")}>
                    <span className="block text-sm font-medium">{i.title}</span>
                    {!i.done && <span className="block text-xs text-muted-foreground">{i.why}</span>}
                  </span>
                  {!i.done && i.href && (
                    <Link href={i.href} className={buttonVariants({ size: "sm", variant: "outline" })}>{i.action ?? "Open"}</Link>
                  )}
                </li>
              ))}
            </ul>
          </DashboardBox>
        )}
        {groups.map((g) => (
          <DashboardBox key={g.key} title={g.title} count={g.items.length} preview={g.items[0]?.title} description={g.description} tone={g.items.some((n) => n.late) ? "warn" : "default"}>
            <NeedsList items={g.items} />
          </DashboardBox>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle>Today</CardTitle>
              <Link href={`/schedule?view=day&date=${today}`} className="text-sm font-medium text-primary hover:underline">Open calendar</Link>
            </CardHeader>
            <CardContent className="text-sm">
              <Suspense
                fallback={
                  <>
                    <AgendaList items={agendaWith([])} />
                    <p className="mt-2 text-xs text-muted-foreground" role="status">Loading calendar events…</p>
                  </>
                }
              >
                <AgendaWithCalendar titan={titan} agendaWith={agendaWith} />
              </Suspense>
              {FEATURES.route && d.stops.length > 1 && (
                <Link href="/route" className="mt-3 inline-block text-xs font-medium text-primary hover:underline">Plan today&apos;s route ({d.stops.length} stops)</Link>
              )}
            </CardContent>
          </Card>

          {main && (
            <Card>
              <CardHeader className="flex flex-row items-center justify-between">
                <CardTitle>{main.name}</CardTitle>
                <Link href={`/jobs?view=board&pipeline=${main.key}`} className="text-sm font-medium text-primary hover:underline">Board</Link>
              </CardHeader>
              <CardContent className="space-y-1.5 text-xs">
                {bars.map((b) => (
                  <Link key={b.key} href={`/jobs?view=list&stage=${b.key}`} className="flex items-center gap-2 hover:underline" aria-label={`${b.name}: ${b.n} jobs${b.stale ? ", some stale" : ""}`}>
                    <span className="w-28 shrink-0 truncate">{b.name}</span>
                    <span className="h-2 flex-1 rounded-full bg-muted">
                      <span className={cn("block h-2 rounded-full", b.stale ? "bg-amber-500" : "bg-(--brand-sage)")} style={{ width: `${(b.n / maxBar) * 100}%` }} />
                    </span>
                    <span className="w-6 text-right font-semibold tabular-nums">{b.n}</span>
                  </Link>
                ))}
                <p className="pt-1 text-muted-foreground">Amber = at least one job past its stale limit.</p>
              </CardContent>
            </Card>
          )}
      </div>
      <div className="mt-5 grid grid-cols-2 gap-3 md:grid-cols-4">
        {tiles.map((t) => (
          <Link key={t.k} href={t.href} className="group rounded-lg border bg-card p-3 hover:border-primary">
            <div className="text-xs text-muted-foreground">{t.k}</div>
            <div className="text-2xl font-semibold tabular-nums">{t.v}</div>
            <div className="text-xs font-medium text-primary group-hover:underline">{t.link} →</div>
          </Link>
        ))}
      </div>

    </>
  );
}
