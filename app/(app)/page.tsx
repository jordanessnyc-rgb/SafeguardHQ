import Link from "next/link";
import { and, count, eq, inArray, isNull, ne, notInArray, sql } from "drizzle-orm";
import { Suspense } from "react";
import { ArrowRight, Briefcase, CalendarClock, CalendarDays, Check, Circle, CircleCheck, FlaskConical, HeartPulse, Hourglass, type LucideIcon, MailCheck, MapPin, Plus, Receipt, Rocket, Sprout, SquareCheckBig } from "lucide-react";
import { EmptyDayArt } from "@/components/inbox/art";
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
import { titanCalendarAccountsFromEnv } from "@/lib/integrations/titan-calendar";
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
    <ol className="relative space-y-1 before:absolute before:top-4 before:bottom-4 before:left-[5.75rem] before:w-px before:bg-border">
      {items.map((it) => {
        const K = AGENDA_KIND[it.kind];
        return (
          <li key={it.key} className="group relative flex items-center gap-3 rounded-2xl py-2.5 pr-2 hover:bg-muted/50">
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
  // Your own Titan calendar when it's connected (matched on your login email), otherwise the main one.
  const accounts = titanCalendarAccountsFromEnv();
  const mine = accounts.find((a) => a.username.toLowerCase() === user.email.toLowerCase()) ?? accounts[0];
  const titan = loadExternal(mine?.titan ?? null, [today], d.hiddenCalendars);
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

  // The ring on the summary card: one arc per "Needs you" box, sized by how many items it holds.
  const R = 52;
  const C = 2 * Math.PI * R;
  const ringParts = groups.filter((g) => g.items.length > 0);
  let ringAt = 0;
  const arcs = ringParts.map((g, i) => {
    const len = (g.items.length / needsCount) * C;
    const arc = { key: g.key, len: Math.max(len - (ringParts.length > 1 ? 5 : 0), 1), at: ringAt, late: g.items.some((n) => n.late), shade: 1 - (i % 3) * 0.22 };
    ringAt += len;
    return arc;
  });
  const TILE = "rounded-3xl bg-card shadow-card ring-1 ring-black/[0.04] dark:ring-white/10";

  return (
    <div>
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-12">
        {/* ---------- summary ---------- */}
        <section className="relative overflow-hidden rounded-3xl bg-[#0c1f14] p-6 text-white shadow-raised col-span-2 min-w-0 lg:col-span-5">
          <div aria-hidden className="pointer-events-none absolute -top-24 -right-20 size-72 rounded-full bg-[#2f9e57] opacity-40 blur-3xl" />
          <div aria-hidden className="pointer-events-none absolute -bottom-28 -left-16 size-64 rounded-full bg-[#50823C] opacity-30 blur-3xl" />
          <div className="relative flex h-full flex-col gap-6">
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <p className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-1 text-xs font-medium text-white/80 ring-1 ring-white/10">
                  <CalendarDays className="size-3.5" aria-hidden />
                  {new Date().toLocaleDateString("en-US", { timeZone: TZ, weekday: "long", month: "short", day: "numeric" })}
                </p>
                <h1 className="mt-4 text-3xl leading-[1.1] font-semibold tracking-tight text-balance">{greeting}{first ? `, ${first}` : ""}</h1>
                <p className="mt-2 text-sm text-white/65">
                  {d.stops.length === 0 ? "No visits today" : `${d.stops.length} ${d.stops.length === 1 ? "visit" : "visits"} today`}
                  {needsCount === 0 ? ", and nothing is waiting on you." : `, and ${needsCount} ${needsCount === 1 ? "thing needs" : "things need"} you.`}
                </p>
              </div>
              <div className="relative size-28 shrink-0" role="img" aria-label={`${needsCount} waiting on you`}>
                <svg viewBox="0 0 120 120" className="size-full -rotate-90">
                  <circle cx="60" cy="60" r={R} fill="none" stroke="white" strokeOpacity="0.1" strokeWidth="10" />
                  {needsCount === 0 ? (
                    <circle cx="60" cy="60" r={R} fill="none" stroke="#6fcf8b" strokeWidth="10" />
                  ) : (
                    arcs.map((a) => (
                      <circle key={a.key} cx="60" cy="60" r={R} fill="none" stroke={a.late ? "#f5b942" : "#6fcf8b"} strokeOpacity={a.late ? 1 : a.shade} strokeWidth="10" strokeLinecap="round" strokeDasharray={`${a.len} ${C - a.len}`} strokeDashoffset={-a.at} />
                    ))
                  )}
                </svg>
                <span className="absolute inset-0 flex flex-col items-center justify-center">
                  {needsCount === 0 ? <Check className="size-8 text-[#6fcf8b]" aria-hidden /> : <span className="text-3xl leading-none font-semibold tabular-nums">{needsCount}</span>}
                  <span className="mt-1 text-[10px] font-medium tracking-wide text-white/55 uppercase">{needsCount === 0 ? "All clear" : "To do"}</span>
                </span>
              </div>
            </div>
            <div className="mt-auto flex flex-wrap gap-2">
              <Link href="/jobs/new" className={cn(buttonVariants(), "rounded-full bg-white px-4 text-[#0c1f14] hover:bg-white/90")}><Plus /> New job</Link>
              <Link href="/properties/new" className={cn(buttonVariants({ variant: "outline" }), "rounded-full border-white/20 bg-white/5 px-4 text-white hover:bg-white/15 hover:text-white")}>New property</Link>
              <Link href={`/schedule?view=day&date=${today}`} className={cn(buttonVariants({ variant: "ghost" }), "rounded-full px-3 text-white/75 hover:bg-white/10 hover:text-white")}>Calendar <ArrowRight /></Link>
            </div>
          </div>
        </section>

        {/* ---------- needs you ---------- */}
        <section className={cn(TILE, "col-span-2 min-w-0 p-4 lg:col-span-7")}>
          <div className="mb-1 flex items-baseline justify-between px-2.5 pt-1">
            <h2 className="font-semibold tracking-tight">Needs you</h2>
            <span className="text-xs text-muted-foreground">{needsCount === 0 ? "Nothing waiting" : `${needsCount} waiting`}</span>
          </div>
          <div className="grid grid-cols-1 gap-x-3 sm:grid-cols-2">
            {setupLeft > 0 && (
              <DashboardBox
                variant="row"
                title="Finish setting up"
                icon={<Rocket />}
                count={setupLeft}
                countLabel={`${d.setup.length - setupLeft} of ${d.setup.length} done`}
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
              <DashboardBox key={g.key} variant="row" title={g.title} icon={<g.icon />} count={g.items.length} preview={g.items[0]?.title} description={g.description} tone={g.items.some((n) => n.late) ? "warn" : "default"}>
                <NeedsList items={g.items} />
              </DashboardBox>
            ))}
          </div>
        </section>

        {/* ---------- totals ---------- */}
        {tiles.map(({ k, v, href, icon: Icon }) => (
          <Link key={k} href={href} className={cn(TILE, "group col-span-1 flex min-w-0 flex-col gap-3 p-4 transition-all sm:p-5 hover:-translate-y-0.5 hover:shadow-raised lg:col-span-3")}>
            <span className="flex items-center justify-between">
              <span className="text-sm text-muted-foreground">{k}</span>
              <span aria-hidden className="flex size-8 items-center justify-center rounded-full bg-muted text-muted-foreground transition-colors group-hover:bg-primary group-hover:text-primary-foreground"><Icon className="size-4" /></span>
            </span>
            <span className="flex items-end justify-between">
              <span className="text-4xl leading-none font-semibold tracking-tight tabular-nums">{v}</span>
              <ArrowRight aria-hidden className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-primary" />
            </span>
          </Link>
        ))}

        {/* ---------- schedule ---------- */}
        <section className={cn(TILE, "col-span-2 min-w-0 p-5 sm:p-6 lg:col-span-5")}>
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-semibold tracking-tight">Today&apos;s schedule</h2>
            <Link href={`/schedule?view=day&date=${today}`} className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline">Open calendar <ArrowRight className="size-3.5" aria-hidden /></Link>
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

        {/* ---------- jobs by stage ---------- */}
        {main && (
          <section className={cn(TILE, "col-span-2 min-w-0 p-5 sm:p-6 lg:col-span-7")}>
            <div className="flex items-center justify-between">
              <h2 className="font-semibold tracking-tight">Jobs by stage</h2>
              <Link href={`/jobs?view=board&pipeline=${main.key}`} className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline">Open board <ArrowRight className="size-3.5" aria-hidden /></Link>
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {main.name} · {mainTotal} open{staleStages > 0 && <span className="font-medium text-amber-700 dark:text-amber-400"> · {staleStages} {staleStages === 1 ? "stage has" : "stages have"} a stale job</span>}
            </p>
            {/* A column per stage, left to right in pipeline order. */}
            <div className="mt-5 hidden items-stretch gap-2 min-[1400px]:flex">
              {bars.map((b) => (
                <Link key={b.key} href={`/jobs?view=list&stage=${b.key}`} title={`${b.name}: ${b.n}`} aria-label={`${b.name}: ${b.n} jobs${b.stale ? ", some stale" : ""}`} className="group flex min-w-0 flex-1 flex-col items-center gap-1.5">
                  <span className={cn("text-xs font-semibold tabular-nums", b.n === 0 && "font-normal text-muted-foreground/60")}>{b.n}</span>
                  <span className="flex h-28 w-full items-end rounded-xl bg-muted/70 p-1 transition-colors group-hover:bg-muted">
                    <span className={cn("block w-full rounded-lg", b.n === 0 ? "bg-transparent" : b.stale ? "bg-linear-to-t from-amber-500 to-amber-300" : "bg-linear-to-t from-primary to-[#58b174]")} style={{ height: `${Math.max((b.n / maxBar) * 100, b.n ? 14 : 0)}%` }} />
                  </span>
                  <span className={cn("h-8 w-full text-center text-[10px] leading-tight", b.n === 0 ? "text-muted-foreground/70" : "text-foreground/80")}>{b.name}</span>
                </Link>
              ))}
            </div>
            {/* Narrower screens have no room for twelve labelled columns: one slim bar per stage instead. */}
            <div className="mt-4 space-y-0.5 text-xs min-[1400px]:hidden">
              {bars.map((b) => (
                <Link key={b.key} href={`/jobs?view=list&stage=${b.key}`} className="flex items-center gap-2 py-1" aria-label={`${b.name}: ${b.n} jobs${b.stale ? ", some stale" : ""}`}>
                  <span className={cn("w-28 shrink-0 truncate", b.n === 0 && "text-muted-foreground")}>{b.name}</span>
                  <span className="h-2.5 flex-1 rounded-full bg-muted">
                    <span className={cn("block h-2.5 rounded-full", b.stale ? "bg-amber-500" : "bg-primary")} style={{ width: `${(b.n / maxBar) * 100}%` }} />
                  </span>
                  <span className={cn("w-5 text-right font-semibold tabular-nums", b.n === 0 && "font-normal text-muted-foreground")}>{b.n}</span>
                </Link>
              ))}
            </div>
            <p className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground"><span aria-hidden className="size-2 rounded-full bg-amber-500" /> Amber = at least one job past its stale limit.</p>
          </section>
        )}
      </div>
    </div>
  );
}
