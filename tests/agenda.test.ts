/** Today's agenda on the dashboard: visits, calendar events and tasks due today, in time order. */
import { describe, expect, it } from "vitest";
import { agendaTime, buildAgenda } from "@/lib/dashboard/agenda";
import type { ScheduleExternal } from "@/lib/schedule/external";

const ev = (o: Partial<ScheduleExternal>): ScheduleExternal =>
  ({ id: "e", calendarUrl: "", title: "Event", location: null, day: "2026-12-02", minutes: 0, durationMinutes: 60, allDay: false, when: "", uid: "", startIso: "", endIso: "", description: null, recurring: false, recurrenceId: null, href: null, etag: null, ...o }) as ScheduleExternal;

describe("buildAgenda", () => {
  it("all-day events first, then everything by New York time", () => {
    const items = buildAgenda({
      visits: [{ id: "j1", jobNumber: "ESS-0412", scheduledAt: new Date("2026-12-02T15:00:00Z"), address: "41-12 Bell Blvd", borough: "Queens", service: "Mold assessment" }], // 10:00 AM
      events: [ev({ id: "e1", title: "Team meeting", minutes: 8 * 60 + 30 }), ev({ id: "e2", title: "Jordan out", allDay: true })],
      tasks: [{ id: "t1", title: "Send W9", dueAt: new Date("2026-12-02T22:00:00Z"), jobNumber: null, jobId: null, contactName: "Renaissance" }], // 5:00 PM
    });
    expect(items.map((i) => [agendaTime(i.minutes), i.kind, i.title])).toEqual([
      ["All day", "event", "Jordan out"],
      ["8:30 AM", "event", "Team meeting"],
      ["10:00 AM", "visit", "41-12 Bell Blvd · Queens"],
      ["5:00 PM", "task", "Send W9"],
    ]);
    expect(items[3]).toMatchObject({ taskId: "t1", meta: "Renaissance", href: "/board?who=me" });
    expect(items[2]).toMatchObject({ href: "/jobs/j1", meta: "Mold assessment · ESS-0412" });
  });
  it("formats times", () => {
    expect(agendaTime(0)).toBe("12:00 AM");
    expect(agendaTime(12 * 60 + 5)).toBe("12:05 PM");
    expect(agendaTime(null)).toBe("All day");
  });
});
