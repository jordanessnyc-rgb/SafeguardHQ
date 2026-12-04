/**
 * Board import: whole boards (groups, columns, items, subitems and their cells) from
 *  - an "ess-boards" JSON bundle (what we build from Monday's API: exact column types and label colors), or
 *  - a Monday.com Excel export (.xlsx: Board menu → Export board to Excel); column types are guessed.
 * Rules:
 *  - a board whose name is already on the Boards list is skipped, so importing the same file twice adds nothing;
 *  - an owner-only board (e.g. one with amounts) is only imported by the OWNER (CLAUDE.md rule 4);
 *  - a Person column whose names don't all match a team member becomes a Text column (nothing is lost);
 *  - a Status value that isn't one of the column's labels becomes a new grey label.
 * Runs in the viewer's RLS transaction.
 */
import { randomUUID } from "node:crypto";
import { isNull, max } from "drizzle-orm";
import { z } from "zod";
import { schema as s, type Tx } from "@/lib/db";
import type { StatusLabel } from "@/db/schema";
import { COLUMN_TYPES, GROUP_COLORS, type ColumnType } from "./index";

const LIMITS = { boards: 30, itemsPerBoard: 6000 };
const hex = z.string().regex(/^#[0-9a-f]{6}$/i);
const cell = z.union([z.string().max(5000), z.boolean(), z.number()]);
const values = z.record(z.string().regex(/^\d+$/), cell);
const sub = z.object({ name: z.string().trim().min(1).max(300), values: values.default({}) });
export const bundleSchema = z.object({
  format: z.literal("ess-boards"),
  version: z.literal(1),
  boards: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(200),
        ownerOnly: z.boolean().default(false),
        groups: z.array(z.object({ name: z.string().trim().min(1).max(120), color: hex.optional() })).min(1).max(200),
        columns: z.array(z.object({ name: z.string().trim().min(1).max(80), type: z.enum(COLUMN_TYPES), labels: z.array(z.object({ label: z.string().trim().min(1).max(60), color: hex })).optional() })).max(60),
        items: z.array(sub.extend({ group: z.number().int().min(0), subitems: z.array(sub).max(500).optional() })).max(LIMITS.itemsPerBoard),
      }),
    )
    .min(1)
    .max(LIMITS.boards),
});
export type Bundle = z.infer<typeof bundleSchema>;
export type BundleBoard = Bundle["boards"][number];

export type ImportResult = { name: string; status: "imported" | "skipped"; reason?: string; boardId?: string; items: number; subitems: number; textColumns: string[] }[];

const norm = (v: string) => v.trim().toLowerCase().replace(/\s+/g, " ");

/** Value text → what the column stores. Returns undefined when the cell should stay empty. */
function toDate(v: string | number | boolean): string | undefined {
  if (typeof v !== "string") return undefined;
  const m = v.trim().match(/^(\d{4}-\d{2}-\d{2})/);
  if (m) return m[1];
  const us = v.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  return us ? `${us[3]}-${us[1].padStart(2, "0")}-${us[2].padStart(2, "0")}` : undefined;
}

export async function importBundle(tx: Tx, bundle: Bundle, viewer: { id: string; role: string | null }, members: { id: string; name: string }[]): Promise<ImportResult> {
  const existing = new Set((await tx.select({ name: s.boards.name }).from(s.boards).where(isNull(s.boards.archivedAt))).map((b) => norm(b.name)));
  const byName = new Map<string, string>();
  for (const m of members) {
    byName.set(norm(m.name), m.id);
    const first = norm(m.name).split(" ")[0];
    if (first && !byName.has(first)) byName.set(first, m.id);
  }
  const results: ImportResult = [];
  for (const b of bundle.boards) {
    const subs = b.items.reduce((n, i) => n + (i.subitems?.length ?? 0), 0);
    if (existing.has(norm(b.name))) {
      results.push({ name: b.name, status: "skipped", reason: "A board with this name is already on the list.", items: 0, subitems: 0, textColumns: [] });
      continue;
    }
    if (b.ownerOnly && viewer.role !== "OWNER") {
      results.push({ name: b.name, status: "skipped", reason: "Owner-only board: Jordan needs to import this one.", items: 0, subitems: 0, textColumns: [] });
      continue;
    }
    const all = b.items.flatMap((i) => [i, ...(i.subitems ?? [])]);

    // Column plan: types (Person → Text when a name doesn't match), labels (add any value that isn't one).
    const textColumns: string[] = [];
    const plan = b.columns.map((c, idx) => {
      const vals = all.map((i) => i.values[String(idx)]).filter((v) => v !== undefined && v !== "" && v !== false);
      let type: ColumnType = c.type;
      if (type === "PERSON" && vals.some((v) => typeof v !== "string" || v.split(",").some((n) => !byName.has(norm(n))))) type = "TEXT";
      if (type === "NUMBER" && vals.some((v) => !Number.isFinite(Number(typeof v === "string" ? v.replace(/[$,\s]/g, "") : v)))) type = "TEXT";
      if (type === "DATE" && vals.some((v) => !toDate(v))) type = "TEXT";
      if (type !== c.type) textColumns.push(c.name);
      const labels: StatusLabel[] = type === "STATUS" ? (c.labels ?? []).map((l) => ({ id: randomUUID(), label: l.label, color: l.color })) : [];
      if (type === "STATUS")
        for (const v of vals) {
          const t = String(v).trim();
          if (t && !labels.some((l) => norm(l.label) === norm(t))) labels.push({ id: randomUUID(), label: t.slice(0, 60), color: "#c4c4c4" });
        }
      return { name: c.name, type, labels };
    });
    const encode = (idx: number, v: string | number | boolean): unknown => {
      const { type, labels } = plan[idx];
      switch (type) {
        case "STATUS":
          return labels.find((l) => norm(l.label) === norm(String(v)))?.id;
        case "PERSON":
          return byName.get(norm(String(v).split(",")[0]));
        case "DATE":
          return toDate(v);
        case "NUMBER":
          return Number(typeof v === "string" ? v.replace(/[$,\s]/g, "") : v);
        case "CHECKBOX":
          return v === true || v === "true" || v === "v" ? true : undefined;
        case "LINK": {
          const t = String(v).trim();
          return /^(https?:\/\/|\/)/i.test(t) ? t : `https://${t}`;
        }
        default:
          return String(v).slice(0, 2000);
      }
    };

    const [{ pos }] = await tx.select({ pos: max(s.boards.position) }).from(s.boards);
    const [board] = await tx.insert(s.boards).values({ name: b.name, ownerOnly: b.ownerOnly, position: (pos ?? 0) + 1 }).returning({ id: s.boards.id });
    const groups = await tx
      .insert(s.boardGroups)
      .values(b.groups.map((g, i) => ({ boardId: board.id, name: g.name, color: g.color ?? GROUP_COLORS[i % GROUP_COLORS.length], position: i })))
      .returning({ id: s.boardGroups.id });
    const columns = plan.length
      ? await tx
          .insert(s.boardColumns)
          .values(plan.map((c, i) => ({ boardId: board.id, name: c.name, type: c.type, position: i, settings: c.type === "STATUS" ? { labels: c.labels } : {} })))
          .returning({ id: s.boardColumns.id })
      : [];

    const cellRows: { itemId: string; columnId: string; value: unknown; updatedBy: string }[] = [];
    const addCells = (itemId: string, vals: Record<string, string | number | boolean>) => {
      for (const [k, v] of Object.entries(vals)) {
        const idx = Number(k);
        if (!columns[idx] || v === "" || v === false) continue;
        const value = encode(idx, v);
        if (value !== undefined && value !== null && value !== "") cellRows.push({ itemId, columnId: columns[idx].id, value, updatedBy: viewer.id });
      }
    };
    const chunk = <T>(xs: T[], n = 500) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));

    const parents: { id: string }[] = [];
    for (const part of chunk(b.items.map((it, i) => ({ it, i })))) {
      const rows = await tx
        .insert(s.boardItems)
        .values(part.map(({ it, i }) => ({ boardId: board.id, groupId: (groups[it.group] ?? groups[0]).id, name: it.name.slice(0, 300), position: i + 1 })))
        .returning({ id: s.boardItems.id });
      parents.push(...rows);
    }
    b.items.forEach((it, i) => addCells(parents[i].id, it.values));
    const subRows = b.items.flatMap((it, i) => (it.subitems ?? []).map((x, j) => ({ x, parent: parents[i].id, groupId: (groups[it.group] ?? groups[0]).id, pos: j + 1 })));
    for (const part of chunk(subRows)) {
      const rows = await tx
        .insert(s.boardItems)
        .values(part.map((r) => ({ boardId: board.id, groupId: r.groupId, parentItemId: r.parent, name: r.x.name.slice(0, 300), position: r.pos })))
        .returning({ id: s.boardItems.id });
      rows.forEach((row, k) => addCells(row.id, part[k].x.values));
    }
    for (const part of chunk(cellRows, 1000)) await tx.insert(s.boardItemValues).values(part);
    existing.add(norm(b.name));
    results.push({ name: b.name, status: "imported", boardId: board.id, items: b.items.length, subitems: subs, textColumns });
  }
  return results;
}

/** Monday.com Excel export → bundle. Layout: board name in A1; per group a title row, a header row starting
 *  "Name", item rows, and under an item with subitems a header row starting "Subitems" with the subitems below it
 *  (name in column B). Types are guessed from the header and the values. */
export function bundleFromMondayRows(rows: (string | number | boolean | Date | null)[][], fallbackName: string): Bundle {
  const txt = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : v === null || v === undefined ? "" : String(v).trim());
  const isBlank = (r: unknown[] | undefined) => !r || r.every((v) => txt(v) === "");
  const name = txt(rows[0]?.[0]) || fallbackName;
  type Raw = { group: number; name: string; cells: Record<string, string>; subitems: { name: string; cells: Record<string, string> }[] };
  const groups: { name: string }[] = [];
  const headers: string[] = [];
  const items: Raw[] = [];
  let head: string[] | null = null;
  let subHead: string[] | null = null;
  for (let r = 1; r < rows.length; r++) {
    const row = rows[r] ?? [];
    const a = txt(row[0]);
    if (isBlank(row)) {
      head = null;
      subHead = null;
      continue;
    }
    if (norm(a) === "name" && !head) {
      head = row.map(txt);
      for (const h of head.slice(1)) if (h && norm(h) !== "subitems" && !headers.includes(h)) headers.push(h);
      if (!groups.length) groups.push({ name: "Group" });
      continue;
    }
    if (norm(a) === "subitems" && head) {
      subHead = row.map(txt);
      for (const h of subHead.slice(2)) if (h && !headers.includes(h)) headers.push(h);
      continue;
    }
    if (!head) {
      // a group title (or anything else before the header row)
      if (a && row.slice(1).every((v) => txt(v) === "")) groups.push({ name: a.slice(0, 120) });
      continue;
    }
    if (subHead && a === "" && txt(row[1]) && items.length) {
      const cells: Record<string, string> = {};
      subHead.forEach((h, i) => {
        if (i > 1 && h && txt(row[i])) cells[h] = txt(row[i]);
      });
      items[items.length - 1].subitems.push({ name: txt(row[1]).slice(0, 300), cells });
      continue;
    }
    subHead = null;
    if (!a) continue;
    const cells: Record<string, string> = {};
    head.forEach((h, i) => {
      if (i > 0 && h && norm(h) !== "subitems" && txt(row[i])) cells[h] = txt(row[i]);
    });
    items.push({ group: Math.max(0, groups.length - 1), name: a.slice(0, 300), cells, subitems: [] });
  }
  if (!groups.length) groups.push({ name: "Group" });

  const all = items.flatMap((i) => [i, ...i.subitems]);
  const columns = headers
    .filter((h) => !/^(item id|last updated|creation log|created at)/i.test(h))
    .map((h) => {
      const vals = all.map((i) => i.cells[h]).filter(Boolean);
      const distinct = new Set(vals.map(norm));
      let type: ColumnType = "TEXT";
      if (vals.length && vals.every((v) => toDate(v))) type = "DATE";
      else if (vals.length && vals.every((v) => /^-?[\d,]*\.?\d+$/.test(v.replace(/[$\s]/g, "")))) type = "NUMBER";
      else if (vals.length && vals.every((v) => v === "v" || /^(true|false)$/i.test(v))) type = "CHECKBOX";
      else if (/status|priority|stage|result|class/i.test(h) && distinct.size <= 15 && vals.every((v) => v.length <= 40)) type = "STATUS";
      else if (/^(owner|person|people|assignee|assigned to)$/i.test(h)) type = "PERSON";
      return { name: h.slice(0, 80), type, ...(type === "STATUS" ? { labels: [...new Map(vals.map((v) => [norm(v), v])).values()].map((label, i) => ({ label: label.slice(0, 60), color: ["#00c875", "#fdab3d", "#e2445c", "#579bfc", "#a25ddc", "#66ccff", "#7f5347", "#c4c4c4"][i % 8] })) } : {}) };
    });
  const idx = new Map(columns.map((c, i) => [c.name, i]));
  const enc = (cells: Record<string, string>) => {
    const v: Record<string, string | boolean> = {};
    for (const [h, val] of Object.entries(cells)) {
      const i = idx.get(h.slice(0, 80));
      if (i === undefined) continue;
      v[String(i)] = columns[i].type === "CHECKBOX" ? val === "v" || /^true$/i.test(val) : val;
    }
    return v;
  };
  return bundleSchema.parse({
    format: "ess-boards",
    version: 1,
    boards: [{ name, ownerOnly: false, groups, columns, items: items.map((i) => ({ group: i.group, name: i.name, values: enc(i.cells), ...(i.subitems.length ? { subitems: i.subitems.map((x) => ({ name: x.name, values: enc(x.cells) })) } : {}) })) }],
  });
}

/** Reads an .xlsx (Monday export) into rows of cell values. */
export async function readXlsxRows(buf: ArrayBuffer): Promise<(string | number | boolean | Date | null)[][]> {
  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  const ws = wb.worksheets[0];
  if (!ws) return [];
  const rows: (string | number | boolean | Date | null)[][] = [];
  ws.eachRow({ includeEmpty: true }, (row, n) => {
    const out: (string | number | boolean | Date | null)[] = [];
    row.eachCell({ includeEmpty: true }, (c, col) => {
      const v = c.value as unknown;
      out[col - 1] =
        v === null || v === undefined
          ? null
          : v instanceof Date || typeof v === "string" || typeof v === "number" || typeof v === "boolean"
            ? v
            : typeof v === "object" && v && "text" in v
              ? String((v as { text: unknown }).text)
              : typeof v === "object" && v && "result" in v
                ? ((v as { result: string | number | null }).result ?? null)
                : typeof v === "object" && v && "richText" in v
                  ? (v as { richText: { text: string }[] }).richText.map((t) => t.text).join("")
                  : String(v);
    });
    rows[n - 1] = out;
  });
  return Array.from(rows, (r) => r ?? []);
}

