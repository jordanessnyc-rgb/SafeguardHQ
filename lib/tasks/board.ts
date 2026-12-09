/**
 * Team to-dos (Workspaces → Team to-dos, formerly "Team board"): a Monday-style view of the CRM's tasks. No new tables: items are
 * `tasks` rows, so they also appear on Tasks, Today and the job/contact pages. Groups are computed
 * (by status, person or due date). Runs in the viewer's RLS transaction.
 */
import { and, desc, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";
import { schema as s, type Tx } from "@/lib/db";
import { TZ } from "@/lib/time";
import { OUTREACH_TITLE_SUFFIX } from "./outreach";

export const GROUP_BY = ["status", "person", "due"] as const;
export type GroupBy = (typeof GROUP_BY)[number];
export const BOARD_STATUSES = ["OPEN", "IN_PROGRESS", "DONE", "CANCELED"] as const;
export type BoardStatus = (typeof BOARD_STATUSES)[number];
/** Done / not-needed items stay on the board this long, then live only on the Tasks history. */
export const DONE_DAYS = 14;

export type BoardItem = {
  id: string;
  title: string;
  notes: string | null;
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
  groupId: string | null;
  sensitive: boolean;
  createdAt: Date;
};

/** "team" = Team to-dos (everything except violation outreach); "outreach" = the Violation outreach workspace. */
export type BoardKind = "team" | "outreach";

export async function loadBoard(tx: Tx, opts: { mine?: string; kind?: BoardKind }) {
  const outreach = sql`(${s.tasks.source} = 'SYSTEM_RULE' and ${s.tasks.title} like ${"%" + OUTREACH_TITLE_SUFFIX})`;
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
        opts.kind === "outreach" ? outreach : opts.kind === "team" ? sql`not ${outreach}` : undefined,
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
    notes: t.description,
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
    groupId: t.todoGroupId,
    sensitive: Boolean(t.airnycCaseId),
    createdAt: t.createdAt,
  }));
  const todoGroups = await tx
    .select({ id: s.todoGroups.id, ownerId: s.todoGroups.ownerId, name: s.todoGroups.name, color: s.todoGroups.color })
    .from(s.todoGroups)
    .orderBy(s.todoGroups.position, s.todoGroups.createdAt);
  return { items, staff: staff.map((p) => ({ id: p.id, name: p.name ?? p.email ?? "Team member" })), todoGroups };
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

const PERSON_COLORS = ["#579bfc", "#a25ddc", "#e2445c", "#00c875", "#fdab3d", "#66ccff"];

export type TodoGroup = { id: string; ownerId: string; name: string; color: string };

export type BoardGroup = {
  key: string;
  title: string;
  color: string;
  items: BoardItem[];
  add?: { status?: BoardStatus; assignee?: string | null; dueInDays?: number; groupId?: string | null };
  /** Set on a group someone made (rename / delete it). */
  todoGroup?: TodoGroup;
};

/** Splits the items into Monday-style groups. Finished items always sit in their own last group. */
export function groupBoard(items: BoardItem[], by: GroupBy, staff: { id: string; name: string }[], now: Date): BoardGroup[] {
  const open = items.filter((i) => i.status === "OPEN" || i.status === "IN_PROGRESS");
  const finished = items.filter((i) => i.status === "DONE" || i.status === "CANCELED");
  const done: BoardGroup = { key: "done", title: `Done (last ${DONE_DAYS} days)`, color: "#00a35c", items: finished };
  if (by === "status")
    return [
      { key: "todo", title: "To do", color: "#7c8798", items: open.filter((i) => i.status === "OPEN"), add: { status: "OPEN" } },
      { key: "working", title: "Working on it", color: "#f2a23a", items: open.filter((i) => i.status === "IN_PROGRESS"), add: { status: "IN_PROGRESS" } },
      done,
    ];
  if (by === "person") {
    const groups: BoardGroup[] = staff.map((p, k) => ({ key: p.id, title: p.name, color: PERSON_COLORS[k % PERSON_COLORS.length], items: open.filter((i) => i.assignee === p.id), add: { assignee: p.id } }));
    const nobody = open.filter((i) => !i.assignee || !staff.some((p) => p.id === i.assignee));
    return [...groups, { key: "nobody", title: "Not assigned", color: "#7c8798", items: nobody, add: { assignee: null } }, done];
  }
  const by_ = (k: ReturnType<typeof dueGroup>) => open.filter((i) => dueGroup(i.dueAt, now) === k);
  return [
    { key: "overdue", title: "Overdue", color: "#e2445c", items: by_("overdue") },
    { key: "today", title: "Today", color: "#f2a23a", items: by_("today"), add: { dueInDays: 0 } },
    { key: "week", title: "This week", color: "#579bfc", items: by_("week"), add: { dueInDays: 3 } },
    { key: "later", title: "Later", color: "#a25ddc", items: by_("later"), add: { dueInDays: 14 } },
    { key: "none", title: "No due date", color: "#7c8798", items: by_("none"), add: {} },
    done,
  ];
}

/** Most urgent first: earliest due date first (overdue on top), no due date last, then newest. */
export const byUrgency = (a: BoardItem, b: BoardItem) =>
  (a.dueAt ? a.dueAt.getTime() : Infinity) - (b.dueAt ? b.dueAt.getTime() : Infinity) || b.createdAt.getTime() - a.createdAt.getTime();

/**
 * Team to-dos "By due date": one column per person (plus "Not assigned" when there are any), each
 * listing that person's open to-dos from most urgent to least. Finished items aren't shown here.
 */
export function columnsBoard(items: BoardItem[], staff: { id: string; name: string }[]): BoardGroup[] {
  const open = items.filter((i) => i.status === "OPEN" || i.status === "IN_PROGRESS").sort(byUrgency);
  const cols: BoardGroup[] = staff.map((p, k) => ({ key: p.id, title: p.name, color: PERSON_COLORS[k % PERSON_COLORS.length], items: open.filter((i) => i.assignee === p.id), add: { assignee: p.id } }));
  const nobody = open.filter((i) => !i.assignee || !staff.some((p) => p.id === i.assignee));
  return nobody.length ? [...cols, { key: "nobody", title: "Not assigned", color: "#7c8798", items: nobody, add: { assignee: null } }] : cols;
}

/**
 * Team to-dos → By person → one person: their main list, then the groups they added (like Boards),
 * then Done. No Overdue / Today / This week buckets; each list runs most urgent first.
 */
export function personBoard(items: BoardItem[], groups: TodoGroup[], personId: string | null): BoardGroup[] {
  const mine = groups.filter((g) => g.ownerId === personId);
  const open = items.filter((i) => i.status === "OPEN" || i.status === "IN_PROGRESS").sort(byUrgency);
  const finished = items.filter((i) => i.status === "DONE" || i.status === "CANCELED");
  const known = new Set(mine.map((g) => g.id));
  return [
    { key: "main", title: "To-dos", color: "#579bfc", items: open.filter((i) => !i.groupId || !known.has(i.groupId)), add: { assignee: personId, groupId: null } },
    ...mine.map((g) => ({ key: g.id, title: g.name, color: g.color, items: open.filter((i) => i.groupId === g.id), add: { assignee: personId, groupId: g.id }, todoGroup: g })),
    { key: "done", title: `Done (last ${DONE_DAYS} days)`, color: "#00a35c", items: finished },
  ];
}
