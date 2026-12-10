import Link from "next/link";
import { Suspense, type ComponentProps } from "react";
import { buttonVariants } from "@/components/ui/button";
import { PageHeader } from "@/components/page-header";
import { requireStaff } from "@/lib/auth/session";
import { schema as s } from "@/lib/db";
import { titanCalendarFromEnv } from "@/lib/integrations/titan-calendar";
import { loadExternal } from "@/lib/schedule/external";
import { loadSchedule, scheduleDays, shiftDay } from "@/lib/schedule/load";
import { nyDate } from "@/lib/time";
import { cn } from "@/lib/utils";
import { FEATURES } from "@/lib/features";
import { PhoneDayView } from "./phone-day-view";
import { ScheduleBoard } from "./schedule-board";

export const metadata = { title: "Calendar" };

const fmt = (d: string, o: Intl.DateTimeFormatOptions) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", ...o });

export default async function SchedulePage({ searchParams }: PageProps<"/schedule">) {
  const user = await requireStaff();
  const sp = await searchParams;
  const view = sp.view === "day" ? "day" : "week";
  const today = nyDate(new Date());
  const date = typeof sp.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(sp.date) ? sp.date : today;
  const days = scheduleDays(date, view);
  // The database and Titan are asked at the same time, not one after the other. The page shows the CRM's
  // jobs as soon as the database answers; Titan (live, not stored, the slow one) streams in after.
  // It needs the hidden-calendar list, which is read first in the same transaction. A Titan outage only hides its events.
  const { data, titanP } = await user.db(async (tx) => {
    const [cfg] = await tx.select({ hidden: s.settings.calendarHiddenUrls }).from(s.settings);
    // Started, not awaited: it runs while loadSchedule queries the database. (It never rejects.)
    const titanP = loadExternal(titanCalendarFromEnv(), days, cfg?.hidden ?? []);
    return { data: await loadSchedule(tx, days), titanP };
  });
  const board = { days, today: data.today, scheduled: data.scheduled, unscheduled: data.unscheduled, staff: data.staff, meId: user.id, isOwner: user.role === "OWNER" };
  const step = view === "day" ? 1 : 7;
  const href = (d: string, v = view) => `/schedule?view=${v}&date=${d}`;
  const title =
    view === "day"
      ? fmt(date, { weekday: "long", month: "long", day: "numeric" })
      : `${fmt(days[0], { month: "short", day: "numeric" })} – ${fmt(days[6], { month: "short", day: "numeric", year: "numeric" })}`;

  return (
    <>
      <PageHeader
        title="Calendar"
        description={title}
        actions={
          <>
            <div className="seg">
              <Link href={href(date, "day")} className={cn("seg-item", view === "day" && "seg-on")}>Day</Link>
              <Link href={href(date, "week")} className={cn("seg-item", view === "week" && "seg-on")}>Week</Link>
            </div>
            <div className="flex gap-1">
              <Link href={href(shiftDay(date, -step))} className={buttonVariants({ size: "sm", variant: "outline" })} aria-label={`Previous ${view}`}>‹</Link>
              <Link href={href(today)} className={cn(buttonVariants({ size: "sm", variant: "outline" }))}>Today</Link>
              <Link href={href(shiftDay(date, step))} className={buttonVariants({ size: "sm", variant: "outline" })} aria-label={`Next ${view}`}>›</Link>
            </div>
            {FEATURES.route && view === "day" && <Link href={`/route?date=${date}`} className={buttonVariants({ size: "sm", variant: "outline" })}>Route for this day</Link>}
          </>
        }
      />
      {sp.view === undefined && <PhoneDayView date={date} />}
      {/* Keyed by the range so the board's local state resets when you change week or day. */}
      <Suspense fallback={<ScheduleBoard key={days.join()} {...board} calendarLoading />}>
        <BoardWithTitan key={days.join()} board={board} titanP={titanP} />
      </Suspense>
    </>
  );
}

/** The board once Titan has answered (or timed out). */
async function BoardWithTitan({ board, titanP }: { board: ComponentProps<typeof ScheduleBoard>; titanP: ReturnType<typeof loadExternal> }) {
  const titan = await titanP;
  return <ScheduleBoard {...board} external={titan.events} calendars={titan.calendars} calendarError={titan.error} />;
}
