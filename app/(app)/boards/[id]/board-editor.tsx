"use client";

import { useMemo, useState, useTransition } from "react";
import { ChevronDown, ChevronRight, ExternalLink, MoreHorizontal, Plus, Search, Trash2 } from "lucide-react";
import { toast } from "sonner";
import type { StatusLabel } from "@/db/schema";
import type { LoadedBoard } from "@/lib/boards";
import { cn } from "@/lib/utils";
import {
  addColumnAction,
  addGroupAction,
  addItemAction,
  addStatusLabelAction,
  addSubitemAction,
  archiveBoardAction,
  bulkDeleteAction,
  bulkMoveAction,
  bulkSetCellAction,
  deleteColumnAction,
  deleteGroupAction,
  deleteItemAction,
  moveItemAction,
  recolorGroupAction,
  renameBoardAction,
  renameColumnAction,
  renameGroupAction,
  renameItemAction,
  setCellAction,
} from "../actions";

type Member = { id: string; name: string };
type Column = LoadedBoard["columns"][number];
const TYPES: [string, string][] = [["TEXT", "Text"], ["STATUS", "Status"], ["PERSON", "Person"], ["DATE", "Date"], ["NUMBER", "Number"], ["CHECKBOX", "Checkbox"], ["LINK", "Link"]];
const LABEL_COLORS = ["#00c875", "#fdab3d", "#e2445c", "#579bfc", "#a25ddc", "#c4c4c4", "#66ccff", "#7f5347"];
const initials = (n: string) => n.split(/\s+/).filter(Boolean).map((w) => w[0]).slice(0, 2).join("").toUpperCase() || "?";

/** An input that saves when you leave it (or press Enter) and the text changed. */
function EditText({ value, onSave, className, placeholder, label, type = "text" }: { value: string; onSave: (v: string) => void; className?: string; placeholder?: string; label: string; type?: string }) {
  const [v, setV] = useState(value);
  return (
    <input
      type={type}
      value={v}
      aria-label={label}
      placeholder={placeholder}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => v !== value && onSave(v)}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") setV(value);
      }}
      className={cn("w-full min-w-0 rounded bg-transparent px-1.5 py-1 outline-none hover:bg-muted/60 focus:bg-card focus:ring-1 focus:ring-primary/40", className)}
    />
  );
}

const ROW = "grid grid-cols-[2.25rem_minmax(0,1fr)_minmax(0,1fr)_2.5rem] sm:[grid-template-columns:var(--cols)]";
const NAME_CELL = "max-sm:col-span-2";
const MENU_CELL = "max-sm:col-start-4 max-sm:row-start-1";
const CELL = "max-sm:col-span-2 max-sm:border-t border-border/60 sm:border-l";
/** The column's name above a cell, on phones only (desktop has the header row). */
const CellLabel = ({ children }: { children: React.ReactNode }) => <span className="block px-1.5 pt-1 text-[10px] font-medium tracking-wide text-muted-foreground uppercase sm:hidden">{children}</span>;

/** Black or white, whichever reads better on a label colour (several Monday colours are light). */
function textOn(hex: string) {
  const n = parseInt(hex.replace("#", ""), 16);
  const lum = (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  return lum > 0.6 ? "#1f2a24" : "#ffffff";
}

function Cell({ col, value, members, today, save, addLabel }: { col: Column; value: unknown; members: Member[]; today: string; save: (v: string | boolean | null) => void; addLabel: (text: string) => void }) {
  if (col.type === "STATUS") {
    const labels: StatusLabel[] = col.settings.labels ?? [];
    const cur = labels.find((l) => l.id === value);
    return (
      <label className="relative flex h-full min-h-10">
        {cur ? (
          <span className="pointer-events-none absolute inset-0 flex items-center justify-center px-1 text-center text-xs font-medium" style={{ background: cur.color, color: textOn(cur.color) }}>
            {cur.label}
          </span>
        ) : (
          <span className="pointer-events-none absolute inset-1 flex items-center justify-center rounded border border-dashed border-muted-foreground/40 text-xs text-muted-foreground">Set status</span>
        )}
        <select
          value={cur?.id ?? ""}
          aria-label={col.name}
          onChange={(e) => {
            if (e.target.value === "__new") {
              const t = window.prompt("New label name");
              if (t?.trim()) addLabel(t.trim());
              return;
            }
            save(e.target.value || null);
          }}
          className="h-full w-full cursor-pointer opacity-0"
        >
          <option value="">(empty)</option>
          {labels.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
          <option value="__new">+ New label…</option>
        </select>
      </label>
    );
  }
  if (col.type === "PERSON") {
    const m = members.find((x) => x.id === value);
    return (
      <label className="flex h-full items-center gap-1.5 px-1.5">
        <span aria-hidden className={cn("flex size-6 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold", m ? "bg-primary/15 text-primary" : "border border-dashed border-muted-foreground/50 text-muted-foreground")}>{m ? initials(m.name) : "+"}</span>
        <select value={m?.id ?? ""} aria-label={col.name} onChange={(e) => save(e.target.value || null)} className={cn("min-w-0 flex-1 cursor-pointer truncate bg-transparent py-1 text-sm outline-none", !m && "text-muted-foreground")}>
          <option value="">Nobody</option>
          {members.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </label>
    );
  }
  if (col.type === "DATE") {
    const v = typeof value === "string" ? value : "";
    return <input type="date" value={v} aria-label={col.name} onChange={(e) => save(e.target.value || null)} className={cn("h-full min-h-9 w-full bg-transparent px-1.5 text-sm outline-none", v && v < today && "text-destructive", !v && "text-transparent focus:text-foreground")} />;
  }
  if (col.type === "CHECKBOX")
    return (
      <label className="flex h-full items-center justify-center">
        <input type="checkbox" checked={value === true} aria-label={col.name} onChange={(e) => save(e.target.checked)} className="size-4 accent-primary" />
      </label>
    );
  if (col.type === "LINK") {
    const v = typeof value === "string" ? value : "";
    return (
      <div className="flex h-full items-center">
        <EditText key={v} value={v} label={col.name} placeholder="Paste a link" onSave={(x) => save(x || null)} className="text-sm" />
        {v && (
          <a href={v} target="_blank" rel="noreferrer" aria-label="Open link" className="px-1 text-primary">
            <ExternalLink className="size-3.5" />
          </a>
        )}
      </div>
    );
  }
  const v = value == null ? "" : String(value);
  return (
    <div className="flex h-full items-center">
      <EditText key={v} value={v} label={col.name} type={col.type === "NUMBER" ? "number" : "text"} onSave={(x) => save(x || null)} className={cn("text-sm", col.type === "NUMBER" && "text-right tabular-nums")} />
    </div>
  );
}

/**
 * The "Add item" row is a full row of the table: type the item, fill any cells on the same row, then press
 * Enter (in the item box) or Add. Everything is saved together; the row then clears for the next one.
 */
function AddRow({ grid, columns, members, today, groupName, onAdd, sub }: { grid: React.CSSProperties; columns: Column[]; members: Member[]; today: string; groupName: string; onAdd: (name: string, vals: Record<string, string | boolean | null>) => void; sub?: boolean }) {
  const [name, setName] = useState("");
  const [vals, setVals] = useState<Record<string, string | boolean | null>>({});
  const [round, setRound] = useState(0);
  const submit = () => {
    if (!name.trim()) {
      toast.error(sub ? "Type the subitem first." : "Type the item first.");
      return;
    }
    onAdd(name.trim(), vals);
    setName("");
    setVals({});
    setRound((r) => r + 1);
  };
  const started = name.trim() !== "" || Object.values(vals).some((v) => v !== null && v !== "" && v !== false);
  return (
    <div role="row" className={cn("border-b border-border/60", sub ? "bg-muted/30" : "bg-muted/10", ROW)} style={grid}>
      <div role="cell" className="flex items-center justify-center text-muted-foreground">
        <Plus className="size-4" />
      </div>
      <div role="cell" className={cn("flex items-center gap-1 pr-2 max-sm:col-span-3 max-sm:py-1", sub && "pl-6")}>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              submit();
            }
          }}
          placeholder={sub ? "Add subitem" : "Add item"}
          aria-label={sub ? `Add subitem to ${groupName}` : `Add item to ${groupName}`}
          className="min-w-0 flex-1 rounded bg-transparent px-1.5 py-1 text-sm outline-none placeholder:text-muted-foreground focus:bg-card focus:ring-1 focus:ring-primary/40"
        />
        {started && (
          <button type="button" onClick={submit} className="shrink-0 rounded bg-primary px-2 py-0.5 text-xs font-medium text-primary-foreground">
            Add
          </button>
        )}
      </div>
      {columns.map((c) => (
        // On phones the extra cells appear once you start typing an item, to keep the list short.
        <div role="cell" key={`${c.id}-${round}`} className={cn(CELL, !started && "max-sm:hidden")}>
          <CellLabel>{c.name}</CellLabel>
          <Cell col={c} value={vals[c.id] ?? null} members={members} today={today} save={(v) => setVals((cur) => ({ ...cur, [c.id]: v }))} addLabel={() => toast("Add the item first, then make a new label in its Status cell.")} />
        </div>
      ))}
      <div role="cell" className="border-border/60 max-sm:hidden sm:border-l" />
    </div>
  );
}

/**
 * Monday-style summary under a Status column: one bar split by label, sized by how many items have each
 * label (empty cells in grey). Hover a piece for the label, % and count.
 */
function StatusSummary({ col, values }: { col: Column; values: unknown[] }) {
  const labels: StatusLabel[] = col.settings.labels ?? [];
  if (!values.length) return null;
  const parts = [...labels.map((l) => ({ key: l.id, label: l.label, color: l.color, n: values.filter((v) => v === l.id).length })), { key: "_", label: "Empty", color: "#c4c4c4", n: values.filter((v) => !labels.some((l) => l.id === v)).length }].filter((p) => p.n > 0);
  const total = values.length;
  return (
    <div className="flex h-full items-center px-1.5 py-2" aria-label={parts.map((p) => `${p.label} ${Math.round((p.n / total) * 100)}%`).join(", ")}>
      <div className="flex h-5 w-full overflow-hidden rounded-sm">
        {parts.map((p) => (
          <div key={p.key} title={`${p.label}: ${Math.round((p.n / total) * 100)}% (${p.n} of ${total})`} style={{ background: p.color, width: `${(p.n / total) * 100}%` }} />
        ))}
      </div>
    </div>
  );
}

export function BoardEditor({ data, members, today }: { data: LoadedBoard; members: Member[]; today: string }) {
  const { board, groups, columns, items, cells } = data;
  const [pending, start] = useTransition();
  const [q, setQ] = useState("");
  const [closed, setClosed] = useState<Record<string, boolean>>(() => Object.fromEntries(groups.map((g) => [g.id, g.collapsed])));
  const [newCol, setNewCol] = useState({ name: "", type: "TEXT", open: false });
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const toggle = (ids: string[], on: boolean) =>
    setPicked((cur) => {
      const next = new Set(cur);
      for (const x of ids) if (on) next.add(x);
      else next.delete(x);
      return next;
    });
  const bulk = (p: Promise<{ error?: string }>, ok: string) => {
    call(p, ok);
    setPicked(new Set());
  };
  const statusCols = columns.filter((c) => c.type === "STATUS");
  const call = (p: Promise<{ error?: string }>, ok?: string) =>
    start(async () => {
      const r = await p;
      if (r.error) toast.error(r.error);
      else if (ok) toast.success(ok);
    });
  // Desktop: one table row per item (--cols). Phones: each item is a small card, its cells two to a line
  // with the column name above each (ROW / CELL classes below), so nothing needs sideways scrolling.
  const grid = { "--cols": `2.25rem minmax(14rem, 1fr) ${columns.map((c) => (c.type === "CHECKBOX" ? "5.5rem" : c.type === "TEXT" || c.type === "LINK" ? "11rem" : "9rem")).join(" ")} 2.5rem` } as React.CSSProperties;
  const [opened, setOpened] = useState<Record<string, boolean>>({});
  /** Subitems by their parent item. */
  const kids = useMemo(() => {
    const m = new Map<string, typeof items>();
    for (const i of items) if (i.parentItemId) m.set(i.parentItemId, [...(m.get(i.parentItemId) ?? []), i]);
    return m;
  }, [items]);
  const needle = q.trim().toLowerCase();
  const matches = (i: (typeof items)[number]) => i.name.toLowerCase().includes(needle) || Object.values(cells[i.id] ?? {}).some((v) => typeof v === "string" && v.toLowerCase().includes(needle));
  /** Top-level items to show: all, or (searching) those that match or have a matching subitem. */
  const shown = useMemo(() => {
    const top = items.filter((i) => !i.parentItemId);
    if (!needle) return top;
    return top.filter((i) => matches(i) || (kids.get(i.id) ?? []).some(matches));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, cells, needle, kids]);
  const isOpen = (id: string) => opened[id] ?? (needle !== "" && (kids.get(id) ?? []).some(matches));

  return (
    <div className={cn("space-y-5", pending && "cursor-progress")}>
      <header className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <EditText key={board.name} value={board.name} label="Board name" onSave={(v) => call(renameBoardAction(board.id, v))} className="text-2xl font-semibold" />
          {board.description && <p className="px-1.5 text-sm text-muted-foreground">{board.description}</p>}
          {board.ownerOnly && <p className="px-1.5 text-xs font-medium text-amber-700 dark:text-amber-400">Owner only: VAs can&apos;t see this board.</p>}
        </div>
        <details className="relative">
          <summary className="flex cursor-pointer list-none items-center rounded-lg p-2 text-muted-foreground hover:bg-muted" aria-label="Board menu">
            <MoreHorizontal className="size-5" />
          </summary>
          <div className="absolute right-0 z-20 mt-1 w-48 rounded-xl bg-popover p-1 shadow-pop ring-1 ring-black/[0.08]">
            <button type="button" onClick={() => window.confirm(`Delete the board "${board.name}"? Its items go with it.`) && start(() => archiveBoardAction(board.id))} className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm text-destructive hover:bg-muted">
              <Trash2 className="size-4" /> Delete board
            </button>
          </div>
        </details>
      </header>

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => { const n = window.prompt("Group name", "New group"); if (n?.trim()) call(addGroupAction(board.id, n.trim())); }} className="inline-flex h-8 items-center gap-1 rounded-lg bg-primary px-3 text-sm font-medium text-primary-foreground">
          <Plus className="size-4" /> New group
        </button>
        <button type="button" onClick={() => setNewCol((c) => ({ ...c, open: !c.open }))} className="inline-flex h-8 items-center gap-1 rounded-lg border px-3 text-sm hover:bg-muted">
          <Plus className="size-4" /> Column
        </button>
        {newCol.open && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!newCol.name.trim()) return;
              call(addColumnAction(board.id, newCol.name.trim(), newCol.type), "Column added");
              setNewCol({ name: "", type: "TEXT", open: false });
            }}
            className="flex items-center gap-1.5"
          >
            <input autoFocus value={newCol.name} onChange={(e) => setNewCol((c) => ({ ...c, name: e.target.value }))} placeholder="Column name" aria-label="Column name" className="h-8 w-36 rounded-lg border bg-card px-2 text-sm" />
            <select value={newCol.type} onChange={(e) => setNewCol((c) => ({ ...c, type: e.target.value }))} aria-label="Column type" className="h-8 rounded-lg border bg-card px-2 text-sm">
              {TYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
            <button type="submit" className="h-8 rounded-lg bg-primary px-3 text-sm font-medium text-primary-foreground">Add</button>
          </form>
        )}
        <label className="ml-auto flex h-8 w-56 items-center gap-1.5 rounded-lg border bg-card px-2 text-sm">
          <Search className="size-4 text-muted-foreground" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search this board" aria-label="Search this board" className="min-w-0 flex-1 bg-transparent outline-none" />
        </label>
      </div>

      {groups.map((g) => {
        const rows = shown.filter((i) => i.groupId === g.id);
        const isClosed = closed[g.id];
        return (
          <section key={g.id} aria-label={g.name}>
            <div className="mb-1.5 flex items-center gap-2" style={{ color: g.color }}>
              <button type="button" onClick={() => setClosed((c) => ({ ...c, [g.id]: !c[g.id] }))} aria-label={isClosed ? "Expand group" : "Collapse group"}>
                <ChevronDown className={cn("size-4 transition-transform", isClosed && "-rotate-90")} />
              </button>
              <details className="relative">
                <summary className="flex size-5 cursor-pointer list-none items-center justify-center rounded hover:bg-muted [&::-webkit-details-marker]:hidden" aria-label={`Change color of ${g.name}`} title="Change color">
                  <span className="size-3 rounded-full" style={{ background: g.color }} />
                </summary>
                <div className="absolute left-0 top-6 z-20 grid w-max grid-cols-4 gap-1.5 rounded-lg border bg-popover p-2 shadow-md">
                  {LABEL_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      aria-label={`Color ${c}`}
                      className={cn("size-6 rounded-full ring-offset-2 hover:ring-2 hover:ring-border", c === g.color && "ring-2 ring-foreground/60")}
                      style={{ background: c }}
                      onClick={(e) => {
                        e.currentTarget.closest("details")?.removeAttribute("open");
                        call(recolorGroupAction(board.id, g.id, c));
                      }}
                    />
                  ))}
                </div>
              </details>
              <div className="w-64 max-w-full font-semibold">
                <EditText key={g.name} value={g.name} label="Group name" onSave={(v) => call(renameGroupAction(board.id, g.id, v))} className="text-base" />
              </div>
              <span className="text-xs text-muted-foreground">{rows.length} {rows.length === 1 ? "item" : "items"}</span>
              <button
                type="button"
                onClick={() => window.confirm(`Delete the group "${g.name}" and its ${rows.length} items?`) && call(deleteGroupAction(board.id, g.id))}
                aria-label={`Delete group ${g.name}`}
                className="ml-1 rounded p-1 text-muted-foreground opacity-60 hover:bg-muted hover:opacity-100"
              >
                <Trash2 className="size-3.5" />
              </button>
            </div>
            {!isClosed && (
              <div className="overflow-x-auto rounded-lg border border-border/70 bg-card" style={{ boxShadow: `inset 4px 0 0 ${g.color}` }}>
                <div role="table" className="text-sm sm:min-w-max">
                  <div role="row" className="hidden border-b text-xs font-medium text-muted-foreground sm:grid sm:[grid-template-columns:var(--cols)]" style={grid}>
                    <div role="columnheader" className="flex items-center justify-center">
                      <input type="checkbox" aria-label={`Select all in ${g.name}`} className="size-3.5 accent-primary" checked={rows.length > 0 && rows.every((r) => picked.has(r.id))} onChange={(e) => toggle(rows.map((r) => r.id), e.target.checked)} />
                    </div>
                    <div role="columnheader" className="py-1.5 pl-2">Item</div>
                    {columns.map((c) => (
                      <div role="columnheader" key={c.id} className="group/col flex items-center border-l border-border/60 px-1">
                        <EditText key={c.name} value={c.name} label="Column name" onSave={(v) => call(renameColumnAction(board.id, c.id, v))} className="text-center text-xs font-medium" />
                        <button type="button" onClick={() => window.confirm(`Delete the column "${c.name}" and everything in it?`) && call(deleteColumnAction(board.id, c.id))} aria-label={`Delete column ${c.name}`} className="hidden shrink-0 p-0.5 group-hover/col:block hover:text-destructive">
                          <Trash2 className="size-3" />
                        </button>
                      </div>
                    ))}
                    <div />
                  </div>
                  {rows.map((it) => {
                    const renderRow = (it: (typeof items)[number], sub: boolean) => (
                    <div role="row" key={it.id} className={cn("group/row border-b border-border/60 max-sm:border-b-4 max-sm:border-b-muted", ROW, sub && "bg-muted/30", picked.has(it.id) && "bg-primary/5")} style={grid}>
                      <div role="cell" className="flex items-center justify-center">
                        <input type="checkbox" aria-label={`Select ${it.name}`} className="size-3.5 accent-primary" checked={picked.has(it.id)} onChange={(e) => toggle([it.id], e.target.checked)} />
                      </div>
                      <div role="cell" className={cn("flex items-center gap-1 pr-2.5 max-sm:py-1 max-sm:font-medium", NAME_CELL, sub && "pl-6")}>
                        {!sub && (
                          <button
                            type="button"
                            onClick={() => setOpened((o) => ({ ...o, [it.id]: !isOpen(it.id) }))}
                            aria-label={isOpen(it.id) ? `Hide subitems of ${it.name}` : `Show subitems of ${it.name}`}
                            aria-expanded={isOpen(it.id)}
                            title={(kids.get(it.id)?.length ?? 0) ? "Subitems" : "Add subitem"}
                            className={cn(
                              "flex h-5 shrink-0 items-center gap-0.5 rounded px-0.5 text-xs text-muted-foreground hover:bg-muted",
                              !(kids.get(it.id)?.length ?? 0) && !isOpen(it.id) && "opacity-0 group-hover/row:opacity-100 focus:opacity-100",
                            )}
                          >
                            <ChevronRight className={cn("size-3.5 transition-transform", isOpen(it.id) && "rotate-90")} />
                            {(kids.get(it.id)?.length ?? 0) > 0 && <span className="rounded bg-muted px-1 tabular-nums">{kids.get(it.id)?.length}</span>}
                          </button>
                        )}
                        <EditText key={it.name} value={it.name} label={sub ? "Subitem" : "Item"} onSave={(v) => call(renameItemAction(board.id, it.id, v))} />
                      </div>
                      {columns.map((c) => (
                        <div role="cell" key={c.id} className={CELL}>
                          <CellLabel>{c.name}</CellLabel>
                          <Cell
                            col={c}
                            value={cells[it.id]?.[c.id]}
                            members={members}
                            today={today}
                            save={(v) => call(setCellAction(board.id, it.id, c.id, v))}
                            addLabel={(t) => call(addStatusLabelAction(board.id, c.id, t, LABEL_COLORS[(c.settings.labels?.length ?? 0) % LABEL_COLORS.length]))}
                          />
                        </div>
                      ))}
                      <div role="cell" className={cn("flex items-center justify-center border-border/60 sm:border-l", MENU_CELL)}>
                        <details className="relative">
                          <summary className="cursor-pointer list-none rounded p-1 text-muted-foreground sm:opacity-50 group-hover/row:opacity-100 hover:bg-muted" aria-label="Item menu">
                            <MoreHorizontal className="size-4" />
                          </summary>
                          <div className="absolute right-0 z-20 mt-1 w-52 rounded-xl bg-popover p-1 shadow-pop ring-1 ring-black/[0.08]">
                            {!sub && groups.filter((x) => x.id !== g.id).map((x) => (
                              <button key={x.id} type="button" onClick={() => call(moveItemAction(board.id, it.id, x.id), `Moved to ${x.name}`)} className="block w-full truncate rounded-lg px-2.5 py-1.5 text-left text-sm hover:bg-muted">
                                Move to {x.name}
                              </button>
                            ))}
                            <button type="button" onClick={() => call(deleteItemAction(board.id, it.id), "Item deleted")} className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm text-destructive hover:bg-muted">
                              <Trash2 className="size-4" /> {sub ? "Delete subitem" : "Delete item"}
                            </button>
                          </div>
                        </details>
                      </div>
                    </div>
                    );
                    return (
                      <div key={it.id} role="rowgroup">
                        {renderRow(it, false)}
                        {isOpen(it.id) && (
                          <>
                            {(kids.get(it.id) ?? []).map((k) => renderRow(k, true))}
                            <AddRow
                              key={`sub-${it.id}-${columns.length}`}
                              sub
                              grid={grid}
                              columns={columns}
                              members={members}
                              today={today}
                              groupName={it.name}
                              onAdd={(n, vals) => call(addSubitemAction(board.id, it.id, n, vals))}
                            />
                          </>
                        )}
                      </div>
                    );
                  })}
                  <AddRow
                    key={`add-${g.id}-${columns.length}`}
                    grid={grid}
                    columns={columns}
                    members={members}
                    today={today}
                    groupName={g.name}
                    onAdd={(n, vals) => call(addItemAction(board.id, g.id, n, vals))}
                  />
                  {rows.length > 0 && statusCols.length > 0 && (
                    <div role="row" className="hidden border-t border-border/60 bg-muted/20 sm:grid sm:[grid-template-columns:var(--cols)]" style={grid}>
                      <div />
                      <div className="flex items-center px-2 text-xs text-muted-foreground">Summary</div>
                      {columns.map((c) => (
                        <div key={c.id} className="border-l border-border/60">
                          {c.type === "STATUS" && <StatusSummary col={c} values={rows.flatMap((r) => [r, ...(kids.get(r.id) ?? [])]).map((r) => cells[r.id]?.[c.id])} />}
                        </div>
                      ))}
                      <div />
                    </div>
                  )}
                </div>
              </div>
            )}
          </section>
        );
      })}
      {groups.length === 0 && <p className="text-sm text-muted-foreground">No groups yet. Click New group to start.</p>}

      {picked.size > 0 && (
        <div role="toolbar" aria-label="Selected items" className="sticky bottom-[calc(1rem+env(safe-area-inset-bottom,0px))] z-30 mx-auto flex w-fit max-w-full flex-wrap items-center gap-2 rounded-xl bg-popover px-3 py-2 text-sm shadow-pop ring-1 ring-black/[0.08]">
          <span className="font-semibold">{picked.size} selected</span>
          {statusCols.map((c) => (
            <select key={c.id} defaultValue="" aria-label={`Set ${c.name}`} onChange={(e) => e.target.value && bulk(bulkSetCellAction(board.id, [...picked], c.id, e.target.value === "_clear" ? null : e.target.value), `${c.name} updated`)} className="h-8 rounded-lg border bg-card px-2">
              <option value="">Set {c.name}…</option>
              {(c.settings.labels ?? []).map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
              <option value="_clear">(clear)</option>
            </select>
          ))}
          <select defaultValue="" aria-label="Move to group" onChange={(e) => e.target.value && bulk(bulkMoveAction(board.id, [...picked], e.target.value), "Moved")} className="h-8 rounded-lg border bg-card px-2">
            <option value="">Move to…</option>
            {groups.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
          <button type="button" onClick={() => window.confirm(`Delete ${picked.size} items?`) && bulk(bulkDeleteAction(board.id, [...picked]), "Deleted")} className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-destructive hover:bg-muted">
            <Trash2 className="size-4" /> Delete
          </button>
          <button type="button" onClick={() => setPicked(new Set())} className="h-8 rounded-lg px-2 text-muted-foreground hover:bg-muted">Clear</button>
        </div>
      )}
    </div>
  );
}
