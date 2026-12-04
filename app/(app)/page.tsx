import Link from "next/link";
import { and, count, eq, inArray, isNull, ne, notInArray, sql } from "drizzle-orm";
import { Suspense } from "react";
import { ArrowRight, Briefcase, CalendarClock, CalendarDays, Check, Circle, CircleCheck, ClipboardCheck, FlaskConical, HeartPulse, Hourglass, type LucideIcon, MailCheck, MapPin, Plus, Receipt, Rocket, Sprout, SquareCheckBig } from "lucide-react";
import { EmptyDayArt, HeroArt } from "@/components/inbox/art";
import { Button, buttonVariants } from "@/components/ui/button";
import { DashboardBox } from "@/components/dashboard-box";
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
const GROUPS: { key: string; title: string; icon: LucideIcon; description: string; kinds: NeedsKind[]; ownerOnly?: boolean }[] = [
  { key: "approve", icon: MailCheck, title: "To approve & file", description: "Drafts waiting for your OK and messages to file. Nothing goes to a client until you approve it.", kinds: ["approve", "file"] },
  { key: "tasks", icon: SquareCheckBig, title: "Tasks due", description: "Your open tasks, most urgent first.", kinds: ["task"] },
  { key: "stale", icon: Hourglass, title: "Stale jobs", description: "Jobs sitting in a stage longer than its limit.", kinds: ["stale"] },
  { key: "lab", icon: FlaskConical, title: "Lab results", description: "Samples back from the lab, waiting for review.", kinds: ["lab"] },
  { key: "invoice", icon: Receipt, title: "Unpaid invoices", description: "Invoices that are open or past due.", kinds: ["invoice"], ownerOnly: true },
  { key: "deadlines", icon: CalendarClock, title: "Deadlines coming up", description: "Expiring licenses and insurance, compliance cycles coming due, and bids due soon.", kinds: ["expiring", "compliance", "bid"] },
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
  visit: { label: "Visit", icon: MapPin, className: "bg-primary text-primary-foreground" },
  event: { label: "Event", icon: CalendarDays, className: "bg-blue-600 text-white" },
  task: { label: "Task", icon: SquareCheckBig, className: "bg-amber-500 text-white" },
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
  if (!items.length)
    return (
      <div className="flex flex-col items-center py-6 text-center">
        <EmptyDayArt className="w-40" />
        <p className="mt-2 font-medium">A clear day</p>
        <p className="text-xs text-muted-foreground">Nothing on today&apos;s calendar and no tasks due today.</p>
      </div>
    );
  return (
    <ol className="relative space-y-1 before:absolute before:top-4 before:bottom-4 before:left-[5.4rem] before:w-px before:bg-border">
      {items.map((it) => {
        const K = AGENDA_KIND[it.kind];
        return (
          <li key={it.key} className="group relative flex items-center gap-3 rounded-xl py-2 pr-2 hover:bg-muted/50">
            <span className="w-16 shrink-0 text-right text-xs leading-5 font-semibold text-foreground/80 tabular-nums">{agendaTime(it.minutes)}</span>
            <span aria-hidden className={cn("relative z-10 flex size-8 shrink-0 items-center justify-center rounded-full shadow-xs ring-4 ring-card", K.className)}>
              <K.icon className="size-4" />
            </span>
            <Link href={it.href} className="min-w-0 flex-1 hover:underline">
              <span className="block truncate font-medium">{it.title}</span>
              <span className="block truncate text-xs text-muted-foreground">{[K.label, it.meta].filter(Boolean).join(" · ")}</span>
            </Link>
            {it.taskId ? (
              <form action={setTaskStatus.bind(null, it.taskId, "DONE", "/")}>
                <Button type="submit" size="sm" variant="ghost" aria-label={`Mark “${it.title}” done`}>
                  <Check /> Done
                </Button>
              </form>
            ) : (
              <ArrowRight aria-hidden className="size-4 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
            )}
          </li>
        );
      })}
    </ol>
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
    { k: "Open jobs", v: d.openJobs.length, href: "/jobs?view=list", icon: Briefcase },
    { k: "Leads", v: count_("LEAD", "QUALIFIED"), href: "/jobs?view=list&stage=LEAD,QUALIFIED", icon: Sprout },
    { k: "Lab pending", v: count_("LAB_PENDING"), href: "/jobs?view=list&stage=LAB_PENDING", icon: FlaskConical },
    { k: "AIRnyc open", v: d.openCases, href: "/airnyc", icon: HeartPulse },
  ];
  const needsCount = groups.reduce((n, g) => n + g.items.length, 0);
  const mainTotal = bars.reduce((n, b) => n + b.n, 0);
  const staleStages = bars.filter((b) => b.stale).length;

  return (
    <>
      <header className="relative mb-5 overflow-hidden rounded-2xl bg-linear-to-br from-[#0d4423] via-[#146432] to-[#3f7a34] text-white shadow-raised">
        <HeroArt className="pointer-events-none absolute inset-y-0 right-0 h-full w-full" />
        <div className="relative space-y-4 px-5 py-5 sm:px-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-medium tracking-wide text-white/70 uppercase">{new Date().toLocaleDateString("en-US", { timeZone: TZ, weekday: "long", month: "long", day: "numeric" })}</p>
              <h1 className="mt-0.5 text-2xl leading-tight font-semibold tracking-tight sm:text-[1.75rem]">{greeting}{first ? `, ${first}` : ""}</h1>
              <p className="mt-1 text-sm text-white/80">
                {d.stops.length === 0 ? "No visits today" : `${d.stops.length} ${d.stops.length === 1 ? "visit" : "visits"} today`}
                {" · "}
                {needsCount === 0 ? "nothing waiting on you" : `${needsCount} ${needsCount === 1 ? "thing needs" : "things need"} you`}
              </p>
            </div>
            <div className="flex gap-2">
              <Link href="/properties/new" className={cn(buttonVariants({ variant: "outline" }), "border-white/30 bg-white/10 text-white hover:bg-white/20 hover:text-white")}>New property</Link>
              <Link href="/jobs/new" className={cn(buttonVariants(), "bg-white text-[#146432] shadow-card hover:bg-white/90")}><Plus /> New job</Link>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {tiles.map(({ k, v, href, icon: Icon }) => (
              <Link key={k} href={href} className="group flex items-center gap-3 rounded-xl bg-white/10 px-3 py-2.5 ring-1 ring-white/15 backdrop-blur-sm transition-colors hover:bg-white/20">
                <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-white/15"><Icon className="size-4.5" /></span>
                <span className="min-w-0">
                  <span className="block text-2xl leading-7 font-semibold tabular-nums">{v}</span>
                  <span className="block truncate text-xs text-white/75">{k}</span>
                </span>
                <ArrowRight aria-hidden className="ml-auto hidden size-4 shrink-0 text-white/50 transition-transform group-hover:translate-x-0.5 sm:block" />
              </Link>
            ))}
          </div>
        </div>
      </header>

      <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold"><ClipboardCheck className="size-4 text-primary" aria-hidden /> Needs you</h2>
      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-[repeat(auto-fit,minmax(10.5rem,1fr))]">
        {setupLeft > 0 && (
          <DashboardBox
            title="Finish setting up"
            icon={<Rocket />}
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
          <DashboardBox key={g.key} title={g.title} icon={<g.icon />} count={g.items.length} preview={g.items[0]?.title} description={g.description} tone={g.items.some((n) => n.late) ? "warn" : "default"}>
            <NeedsList items={g.items} />
          </DashboardBox>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="panel min-w-0 p-5">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="flex items-center gap-2 font-semibold"><CalendarDays className="size-4 text-primary" aria-hidden /> Today&apos;s schedule</h2>
            <Link href={`/schedule?view=day&date=${today}`} className="text-sm font-medium text-primary hover:underline">Open calendar</Link>
          </div>
          <div className="text-sm">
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
          </div>
        </section>

        {main && (
          <section className="panel min-w-0 p-5">
            <div className="mb-1 flex items-center justify-between">
              <h2 className="flex items-center gap-2 font-semibold"><Briefcase className="size-4 text-primary" aria-hidden /> Jobs by stage</h2>
              <Link href={`/jobs?view=board&pipeline=${main.key}`} className="text-sm font-medium text-primary hover:underline">Open board</Link>
            </div>
            <p className="mb-3 text-xs text-muted-foreground">
              {main.name} · {mainTotal} open{staleStages > 0 && <span className="font-medium text-amber-700 dark:text-amber-400"> · {staleStages} {staleStages === 1 ? "stage has" : "stages have"} a stale job</span>}
            </p>
            {/* One strip for the whole pipeline: each stage's share of the open jobs. */}
            {mainTotal > 0 && (
              <div className="mb-4 flex h-3 gap-0.5 overflow-hidden rounded-full" aria-hidden>
                {bars.filter((b) => b.n > 0).map((b) => (
                  <span key={b.key} title={`${b.name}: ${b.n}`} className={cn("h-full first:rounded-l-full last:rounded-r-full", b.stale ? "bg-amber-500" : "bg-primary")} style={{ flexGrow: b.n, opacity: b.stale ? 1 : 0.55 + 0.45 * (b.n / maxBar) }} />
                ))}
              </div>
            )}
            <div className="space-y-0.5 text-xs">
              {bars.map((b) => (
                <Link key={b.key} href={`/jobs?view=list&stage=${b.key}`} className="flex items-center gap-2 rounded-lg px-1.5 py-1 hover:bg-muted/60" aria-label={`${b.name}: ${b.n} jobs${b.stale ? ", some stale" : ""}`}>
                  <span className={cn("w-28 shrink-0 truncate", b.n === 0 && "text-muted-foreground")}>{b.name}</span>
                  <span className="h-2.5 flex-1 rounded-full bg-muted">
                    <span className={cn("block h-2.5 rounded-full", b.stale ? "bg-linear-to-r from-amber-400 to-amber-500" : "bg-linear-to-r from-(--brand-sage) to-primary")} style={{ width: `${(b.n / maxBar) * 100}%` }} />
                  </span>
                  <span className={cn("w-6 text-right font-semibold tabular-nums", b.n === 0 && "font-normal text-muted-foreground")}>{b.n}</span>
                </Link>
              ))}
            </div>
            <p className="mt-3 flex items-center gap-1.5 text-xs text-muted-foreground"><span aria-hidden className="size-2 rounded-full bg-amber-500" /> Amber = at least one job past its stale limit.</p>
          </section>
        )}
      </div>
    </>
  );
}
