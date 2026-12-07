/**
 * Boards (Workspaces → Boards): Monday-style boards the team builds. Runs in the viewer's RLS transaction:
 * owner-only boards are invisible to VAs (0040). Items are soft-deleted (archived_at) so a mistake can be
 * undone from the database; groups and columns are removed for real (with their cells).
 */
import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray, isNull, max, sql } from "drizzle-orm";
import { z } from "zod";
import { schema as s, type Tx } from "@/lib/db";
import type { StatusLabel } from "@/db/schema";

export const COLUMN_TYPES = ["TEXT", "STATUS", "PERSON", "DATE", "NUMBER", "CHECKBOX", "LINK"] as const;
export type ColumnType = (typeof COLUMN_TYPES)[number];
export const COLUMN_LABEL: Record<ColumnType, string> = { TEXT: "Text", STATUS: "Status", PERSON: "Person", DATE: "Date", NUMBER: "Number", CHECKBOX: "Checkbox", LINK: "Link" };
export const GROUP_COLORS = ["#579bfc", "#a25ddc", "#00c875", "#fdab3d", "#e2445c", "#66ccff", "#7f5347", "#c4c4c4"];

const label = (l: string, color: string): StatusLabel => ({ id: randomUUID(), label: l, color });
export const DEFAULT_STATUS = () => [label("Not started", "#c4c4c4"), label("Working on it", "#fdab3d"), label("Stuck", "#e2445c"), label("Done", "#00c875")];

type Template = { key: string; name: string; description: string; groups: string[]; columns: { name: string; type: ColumnType; labels?: [string, string][] }[]; items?: Record<number, string[]> };
export const TEMPLATES: Template[] = [
  { key: "blank", name: "Blank board", description: "Person, Status and Date columns; add your own.", groups: ["This week", "Next week", "Done"], columns: [{ name: "Person", type: "PERSON" }, { name: "Status", type: "STATUS" }, { name: "Date", type: "DATE" }] },
  {
    key: "todo",
    name: "To-do list",
    description: "Who, status, priority and due date.",
    groups: ["To do", "Doing", "Done"],
    columns: [
      { name: "Owner", type: "PERSON" },
      { name: "Status", type: "STATUS" },
      { name: "Priority", type: "STATUS", labels: [["Low", "#579bfc"], ["Medium", "#fdab3d"], ["High", "#e2445c"]] },
      { name: "Due date", type: "DATE" },
      { name: "Notes", type: "TEXT" },
    ],
  },
  {
    key: "inspections",
    name: "Inspection reports",
    description: "From field work to report sent.",
    groups: ["Scheduled", "In progress", "Sent"],
    columns: [
      { name: "Address", type: "TEXT" },
      { name: "Inspector", type: "PERSON" },
      { name: "Status", type: "STATUS", labels: [["Scheduled", "#c4c4c4"], ["Field done", "#579bfc"], ["Waiting on lab", "#a25ddc"], ["Drafting", "#fdab3d"], ["Sent", "#00c875"]] },
      { name: "Report due", type: "DATE" },
      { name: "Files", type: "LINK" },
    ],
  },
  {
    key: "clients",
    name: "Client tracker",
    description: "Clients, their contact and what's next.",
    groups: ["Active", "Due this cycle", "Done"],
    columns: [
      { name: "Contact", type: "TEXT" },
      { name: "Phone", type: "TEXT" },
      { name: "Status", type: "STATUS" },
      { name: "Next due", type: "DATE" },
      { name: "Notes", type: "TEXT" },
    ],
  },
  {
    key: "applications",
    name: "Applications tracker",
    description: "Filings with an agency (e.g. HPD exemptions) and where they stand.",
    groups: ["Pending", "Approved", "Denied"],
    columns: [
      { name: "Unit", type: "TEXT" },
      { name: "Owner", type: "TEXT" },
      { name: "Status", type: "STATUS", labels: [["To do", "#c4c4c4"], ["Submitted", "#579bfc"], ["Approved", "#00c875"], ["Denied", "#e2445c"]] },
      { name: "Filed", type: "DATE" },
      { name: "Reference #", type: "TEXT" },
    ],
  },
];

export type BoardProgress = { label: string; color: string; n: number }[];

/** The board list, each with a progress bar from its first Status column (label counts; empty in grey). */
export async function listBoards(tx: Tx) {
  const boards = await tx
    .select({ id: s.boards.id, name: s.boards.name, ownerOnly: s.boards.ownerOnly })
    .from(s.boards)
    .where(isNull(s.boards.archivedAt))
    .orderBy(asc(s.boards.position), asc(s.boards.createdAt));
  if (!boards.length) return [];
  const ids = boards.map((b) => b.id);
  const statusCols = await tx
    .select({ id: s.boardColumns.id, boardId: s.boardColumns.boardId, settings: s.boardColumns.settings })
    .from(s.boardColumns)
    .where(and(inArray(s.boardColumns.boardId, ids), eq(s.boardColumns.type, "STATUS")))
    .orderBy(asc(s.boardColumns.position), asc(s.boardColumns.createdAt));
  const firstCol = new Map<string, (typeof statusCols)[number]>();
  for (const c of statusCols) if (!firstCol.has(c.boardId)) firstCol.set(c.boardId, c);
  const items = await tx
    .select({ id: s.boardItems.id, boardId: s.boardItems.boardId })
    .from(s.boardItems)
    .where(and(inArray(s.boardItems.boardId, ids), isNull(s.boardItems.archivedAt)));
  const colIds = [...firstCol.values()].map((c) => c.id);
  const values = colIds.length && items.length
    ? await tx.select({ itemId: s.boardItemValues.itemId, columnId: s.boardItemValues.columnId, value: s.boardItemValues.value }).from(s.boardItemValues).where(inArray(s.boardItemValues.columnId, colIds))
    : [];
  return boards.map((b) => {
    const col = firstCol.get(b.id);
    const total = items.filter((i) => i.boardId === b.id).length;
    if (!col || !total) return { ...b, progress: [] as BoardProgress };
    const live = new Set(items.filter((i) => i.boardId === b.id).map((i) => i.id)); // archived items don't count
    const vals = values.filter((v) => v.columnId === col.id && live.has(v.itemId)).map((v) => v.value);
    const progress: BoardProgress = (col.settings.labels ?? []).map((l) => ({ label: l.label, color: l.color, n: vals.filter((v) => v === l.id).length }));
    const labelled = progress.reduce((n, p) => n + p.n, 0);
    progress.push({ label: "Empty", color: "#c4c4c4", n: Math.max(0, total - labelled) });
    return { ...b, progress: progress.filter((p) => p.n > 0) };
  });
}

/**
 * Reorder the boards the viewer can see (the order of the board list, shared by the team). `ids` is the
 * whole visible list in its new order. The visible boards swap their positions among themselves, so a
 * VA's reorder leaves the owner-only boards they can't see where they were.
 */
export async function reorderBoards(tx: Tx, ids: string[]) {
  const visible = await tx
    .select({ id: s.boards.id, position: s.boards.position })
    .from(s.boards)
    .where(isNull(s.boards.archivedAt))
    .orderBy(asc(s.boards.position), asc(s.boards.createdAt));
  const known = new Set(visible.map((b) => b.id));
  if (ids.length !== visible.length || new Set(ids).size !== ids.length || ids.some((i) => !known.has(i))) {
    throw new Error("The board list changed. Reload the page and try again.");
  }
  // The slots the visible boards hold now, made strictly increasing (older boards may share position 0).
  const slots: number[] = [];
  for (const b of visible) slots.push(slots.length ? Math.max(b.position, slots[slots.length - 1] + 1) : b.position);
  const was = new Map(visible.map((b) => [b.id, b.position]));
  for (const [i, id] of ids.entries()) {
    if (was.get(id) !== slots[i]) await tx.update(s.boards).set({ position: slots[i] }).where(eq(s.boards.id, id));
  }
}

export async function createBoard(tx: Tx, input: { name: string; templateKey: string; ownerOnly: boolean }) {
  const t = TEMPLATES.find((x) => x.key === input.templateKey) ?? TEMPLATES[0];
  const [{ pos }] = await tx.select({ pos: max(s.boards.position) }).from(s.boards);
  const [board] = await tx.insert(s.boards).values({ name: input.name, description: t.key === "blank" ? null : t.description, ownerOnly: input.ownerOnly, position: (pos ?? 0) + 1 }).returning();
  await tx.insert(s.boardGroups).values(t.groups.map((name, i) => ({ boardId: board.id, name, color: GROUP_COLORS[i % GROUP_COLORS.length], position: i })));
  await tx.insert(s.boardColumns).values(
    t.columns.map((c, i) => ({
      boardId: board.id,
      name: c.name,
      type: c.type,
      position: i,
      settings: c.type === "STATUS" ? { labels: c.labels ? c.labels.map(([l, color]) => label(l, color)) : DEFAULT_STATUS() } : {},
    })),
  );
  return board;
}

export async function loadBoard(tx: Tx, id: string) {
  const [board] = await tx.select().from(s.boards).where(and(eq(s.boards.id, id), isNull(s.boards.archivedAt)));
  if (!board) return null;
  const [groups, columns, items] = [
    await tx.select().from(s.boardGroups).where(eq(s.boardGroups.boardId, id)).orderBy(asc(s.boardGroups.position), asc(s.boardGroups.createdAt)),
    await tx.select().from(s.boardColumns).where(eq(s.boardColumns.boardId, id)).orderBy(asc(s.boardColumns.position), asc(s.boardColumns.createdAt)),
    await tx.select().from(s.boardItems).where(and(eq(s.boardItems.boardId, id), isNull(s.boardItems.archivedAt))).orderBy(asc(s.boardItems.position), asc(s.boardItems.createdAt)),
  ];
  const values = items.length ? await tx.select().from(s.boardItemValues).where(inArray(s.boardItemValues.itemId, items.map((i) => i.id))) : [];
  const cells: Record<string, Record<string, unknown>> = {};
  for (const v of values) (cells[v.itemId] ??= {})[v.columnId] = v.value;
  return { board, groups, columns, items, cells };
}
export type LoadedBoard = NonNullable<Awaited<ReturnType<typeof loadBoard>>>;

/** Checks a cell value against its column type; null clears the cell. */
export function parseValue(type: ColumnType, raw: unknown, labels: StatusLabel[] = []): unknown {
  if (raw === null || raw === "" || raw === undefined) return null;
  switch (type) {
    case "TEXT":
      return z.string().max(2000).parse(raw);
    case "LINK": {
      const v = z.string().trim().max(2000).parse(raw);
      return /^(https?:\/\/|\/)/i.test(v) ? v : `https://${v}`;
    }
    case "STATUS": {
      const v = z.string().parse(raw);
      if (!labels.some((l) => l.id === v)) throw new Error("That status isn't on this column.");
      return v;
    }
    case "PERSON":
      return z.uuid().parse(raw);
    case "DATE":
      return z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-12-31.").parse(raw);
    case "NUMBER":
      return z.coerce.number().finite().parse(raw);
    case "CHECKBOX":
      return raw === true || raw === "true" || raw === "on";
  }
}

export async function setCell(tx: Tx, itemId: string, columnId: string, raw: unknown, userId: string) {
  const [col] = await tx.select().from(s.boardColumns).where(eq(s.boardColumns.id, columnId));
  const [item] = await tx.select({ boardId: s.boardItems.boardId }).from(s.boardItems).where(eq(s.boardItems.id, itemId));
  if (!col || !item || col.boardId !== item.boardId) throw new Error("That cell no longer exists.");
  const value = parseValue(col.type, raw, col.settings.labels ?? []);
  if (value === null) {
    await tx.delete(s.boardItemValues).where(and(eq(s.boardItemValues.itemId, itemId), eq(s.boardItemValues.columnId, columnId)));
    return null;
  }
  await tx
    .insert(s.boardItemValues)
    .values({ itemId, columnId, value, updatedBy: userId })
    .onConflictDoUpdate({ target: [s.boardItemValues.itemId, s.boardItemValues.columnId], set: { value: sql`excluded.value`, updatedAt: sql`now()`, updatedBy: userId } });
  return value;
}

export async function addItem(tx: Tx, groupId: string, name: string) {
  const [g] = await tx.select({ boardId: s.boardGroups.boardId }).from(s.boardGroups).where(eq(s.boardGroups.id, groupId));
  if (!g) throw new Error("That group no longer exists.");
  const [{ pos }] = await tx.select({ pos: max(s.boardItems.position) }).from(s.boardItems).where(eq(s.boardItems.groupId, groupId));
  const [item] = await tx.insert(s.boardItems).values({ boardId: g.boardId, groupId, name, position: (pos ?? 0) + 1 }).returning();
  return item;
}

/** A subitem under an item (same board and group), placed last among its siblings. */
export async function addSubitem(tx: Tx, parentId: string, name: string) {
  const [p] = await tx.select({ boardId: s.boardItems.boardId, groupId: s.boardItems.groupId, parentItemId: s.boardItems.parentItemId }).from(s.boardItems).where(eq(s.boardItems.id, parentId));
  if (!p) throw new Error("That item no longer exists.");
  if (p.parentItemId) throw new Error("Subitems can't have their own subitems.");
  const [{ pos }] = await tx.select({ pos: max(s.boardItems.position) }).from(s.boardItems).where(eq(s.boardItems.parentItemId, parentId));
  const [item] = await tx.insert(s.boardItems).values({ boardId: p.boardId, groupId: p.groupId, parentItemId: parentId, name, position: (pos ?? 0) + 1 }).returning();
  return item;
}

export async function addGroup(tx: Tx, boardId: string, name: string) {
  const existing = await tx.select({ position: s.boardGroups.position }).from(s.boardGroups).where(eq(s.boardGroups.boardId, boardId));
  const [g] = await tx
    .insert(s.boardGroups)
    .values({ boardId, name, color: GROUP_COLORS[existing.length % GROUP_COLORS.length], position: Math.max(-1, ...existing.map((e) => e.position)) + 1 })
    .returning();
  return g;
}

export async function addColumn(tx: Tx, boardId: string, name: string, type: ColumnType) {
  const existing = await tx.select({ position: s.boardColumns.position }).from(s.boardColumns).where(eq(s.boardColumns.boardId, boardId));
  const [c] = await tx
    .insert(s.boardColumns)
    .values({ boardId, name, type, position: Math.max(-1, ...existing.map((e) => e.position)) + 1, settings: type === "STATUS" ? { labels: DEFAULT_STATUS() } : {} })
    .returning();
  return c;
}

export async function addStatusLabel(tx: Tx, columnId: string, text: string, color: string) {
  const [col] = await tx.select().from(s.boardColumns).where(eq(s.boardColumns.id, columnId));
  if (!col || col.type !== "STATUS") throw new Error("Labels only go on Status columns.");
  const labels = [...(col.settings.labels ?? []), label(text, color)];
  await tx.update(s.boardColumns).set({ settings: { ...col.settings, labels } }).where(eq(s.boardColumns.id, columnId));
  return labels;
}
