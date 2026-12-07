/**
 * Team to-dos (Workspaces → Team to-dos, formerly "Team board"): a Monday-style view of the CRM's tasks. No new tables: items are
 * `tasks` rows, so they also appear on Tasks, Today and the job/contact pages. Groups are computed
 * (by status, person or due date). Runs in the viewer's RLS transaction.
 */
import { and, desc, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";
import { schema as s, type Tx } from "@/lib/db";
import { TZ } from "@/lib/time";
import { isViolationOutreach, OUTREACH_LABEL } from "./outreach";

export const GROUP_BY = ["status", "person", "due"] as const;
export type GroupBy = (typeof GROUP_BY)[number];
export const BOARD_STATUSES = ["OPEN", "IN_PROGRESS", "DONE", "CANCELED"] as const;
export type BoardStatus = (typeof BOARD_STATUSES)[number];
/** Done / not-needed items stay on the board this long, then live only on the Tasks history. */
export const DONE_DAYS = 14;

export type BoardItem = {
  id: string;
  title: string;
  status: BoardStatus;
  dueAt: Date | null;
  assignee: string | null;
  source: string;
  jobId: string | null;
  jobNumber: string | null;
  contactId: string | null;
  contactName: string | null;
  propertyId: string | null;
  propertyAddress: string | null;
  sensitive: boolean;
  createdAt: Date;
};

export async function loadBoard(tx: Tx, opts: { mine?: string }) {
  const rows = await tx
    .select({ t: s.tasks, jobNumber: s.jobs.jobNumber, first: s.contacts.firstName, last: s.contacts.lastName, address: s.properties.addressLine })
    .from(s.tasks)
    .leftJoin(s.jobs, eq(s.jobs.id, s.tasks.jobId))
    .leftJoin(s.contacts, eq(s.contacts.id, s.tasks.contactId))
    .leftJoin(s.properties, eq(s.properties.id, s.tasks.propertyId))
    .where(
      and(
        isNull(s.tasks.archivedAt),
        or(inArray(s.tasks.status, ["OPEN", "IN_PROGRESS"]), gt(sql`coalesce(${s.tasks.completedAt}, ${s.tasks.updatedAt})`, sql`now() - make_interval(days => ${DONE_DAYS})`)),
        opts.mine ? eq(s.tasks.assignee, opts.mine) : undefined,
      ),
    )
    .orderBy(sql`${s.tasks.dueAt} asc nulls last`, desc(s.tasks.createdAt))
    .limit(600);
  const staff = await tx
    .select({ id: s.profiles.userId, name: s.profiles.fullName, email: s.profiles.email })
    .from(s.profiles)
    .where(sql`${s.profiles.role} in ('OWNER', 'VA')`)
    .orderBy(s.profiles.fullName);
  const items: BoardItem[] = rows.map(({ t, jobNumber, first, last, address }) => ({
    id: t.id,
    title: t.title,
    status: t.status as BoardStatus,
    dueAt: t.dueAt,
    assignee: t.assignee,
    source: t.source,
    jobId: t.jobId,
    jobNumber,
    contactId: t.contactId,
    contactName: [first, last].filter(Boolean).join(" ") || null,
    propertyId: t.propertyId,
    propertyAddress: address,
    sensitive: Boolean(t.airnycCaseId),
    createdAt: t.createdAt,
  }));
  return { items, staff: staff.map((p) => ({ id: p.id, name: p.name ?? p.email ?? "Team member" })) };
}

const nyDay = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: TZ });

/** Which due-date group an item is in (New York days). */
export function dueGroup(dueAt: Date | null, now: Date): "overdue" | "today" | "week" | "later" | "none" {
  if (!dueAt) return "none";
  const d = nyDay(dueAt);
  const today = nyDay(now);
  if (d < today) return "overdue";
  if (d === today) return "today";
  return d <= nyDay(new Date(now.getTime() + 7 * 86_400_000)) ? "week" : "later";
}

export type BoardGroup = { key: string; title: string; color: string; items: BoardItem[]; add?: { status?: BoardStatus; assignee?: string | null; dueInDays?: number } };

/** Splits the items into Monday-style groups. Finished items always sit in their own last group. */
export function groupBoard(items: BoardItem[], by: GroupBy, staff: { id: string; name: string }[], now: Date): BoardGroup[] {
  const isOpen = (i: BoardItem) => i.status === "OPEN" || i.status === "IN_PROGRESS";
  // Open violation-outreach to-dos live in their own folder at the top, whatever the grouping.
  const outreach = items.filter((i) => isOpen(i) && isViolationOutreach(i));
  const folder: BoardGroup[] = outreach.length ? [{ key: "outreach", title: OUTREACH_LABEL, color: "#bb3354", items: outreach }] : [];
  const open = items.filter((i) => isOpen(i) && !isViolationOutreach(i));
  const finished = items.filter((i) => i.status === "DONE" || i.status === "CANCELED");
  const done: BoardGroup = { key: "done", title: `Done (last ${DONE_DAYS} days)`, color: "#00a35c", items: finished };
  if (by === "status")
    return [
      ...folder,
      { key: "todo", title: "To do", color: "#7c8798", items: open.filter((i) => i.status === "OPEN"), add: { status: "OPEN" } },
      { key: "working", title: "Working on it", color: "#f2a23a", items: open.filter((i) => i.status === "IN_PROGRESS"), add: { status: "IN_PROGRESS" } },
      done,
    ];
  if (by === "person") {
    const groups: BoardGroup[] = staff.map((p, k) => ({ key: p.id, title: p.name, color: ["#579bfc", "#a25ddc", "#e2445c", "#00c875", "#fdab3d", "#66ccff"][k % 6], items: open.filter((i) => i.assignee === p.id), add: { assignee: p.id } }));
    const nobody = open.filter((i) => !i.assignee || !staff.some((p) => p.id === i.assignee));
    return [...folder, ...groups, { key: "nobody", title: "Not assigned", color: "#7c8798", items: nobody, add: { assignee: null } }, done];
  }
  const by_ = (k: ReturnType<typeof dueGroup>) => open.filter((i) => dueGroup(i.dueAt, now) === k);
  return [
    ...folder,
    { key: "overdue", title: "Overdue", color: "#e2445c", items: by_("overdue") },
    { key: "today", title: "Today", color: "#f2a23a", items: by_("today"), add: { dueInDays: 0 } },
    { key: "week", title: "This week", color: "#579bfc", items: by_("week"), add: { dueInDays: 3 } },
    { key: "later", title: "Later", color: "#a25ddc", items: by_("later"), add: { dueInDays: 14 } },
    { key: "none", title: "No due date", color: "#7c8798", items: by_("none"), add: {} },
    done,
  ];
}
