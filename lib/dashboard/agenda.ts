/**
 * "Today" on the dashboard: one list, in time order, of today's job visits, Titan calendar events and the
 * viewer's tasks due today. All-day calendar events come first; then everything by its time.
 */
import type { ScheduleExternal } from "@/lib/schedule/external";

export type AgendaItem = {
  key: string;
  kind: "visit" | "event" | "task";
  /** Minutes after midnight (New York); null = all day. */
  minutes: number | null;
  title: string;
  meta: string | null;
  href: string;
  taskId?: string;
};

const nyMinutes = (d: Date) => {
  const [h, m] = d.toLocaleTimeString("en-GB", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hour12: false }).split(":").map(Number);
  return (h % 24) * 60 + m;
};

export function buildAgenda(input: {
  visits: { id: string; jobNumber: string; scheduledAt: Date | null; address: string | null; borough: string | null; service: string }[];
  events: ScheduleExternal[];
  tasks: { id: string; title: string; dueAt: Date | null; jobNumber: string | null; jobId: string | null; contactName: string | null }[];
}): AgendaItem[] {
  const items: AgendaItem[] = [
    ...input.visits.map((v) => ({
      key: `v-${v.id}`,
      kind: "visit" as const,
      minutes: v.scheduledAt ? nyMinutes(v.scheduledAt) : null,
      title: `${v.address ?? "No address"}${v.borough ? ` · ${v.borough}` : ""}`,
      meta: `${v.service} · ${v.jobNumber}`,
      href: `/jobs/${v.id}`,
    })),
    ...input.events.map((e) => ({
      key: `e-${e.id}`,
      kind: "event" as const,
      minutes: e.allDay ? null : e.minutes,
      title: e.title || "(no title)",
      meta: e.location,
      href: `/schedule?view=day&date=${e.day}`,
    })),
    ...input.tasks.map((t) => ({
      key: `t-${t.id}`,
      kind: "task" as const,
      minutes: t.dueAt ? nyMinutes(t.dueAt) : null,
      title: t.title,
      meta: [t.jobNumber, t.contactName].filter(Boolean).join(" · ") || null,
      href: t.jobId ? `/jobs/${t.jobId}` : "/board?who=me",
      taskId: t.id,
    })),
  ];
  const order = { event: 0, visit: 1, task: 2 } as const;
  return items.sort((a, b) => (a.minutes ?? -1) - (b.minutes ?? -1) || order[a.kind] - order[b.kind] || a.title.localeCompare(b.title));
}

export function agendaTime(minutes: number | null) {
  if (minutes == null) return "All day";
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}
