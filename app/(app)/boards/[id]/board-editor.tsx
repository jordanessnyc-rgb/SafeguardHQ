"use client";

import { useMemo, useState, useTransition } from "react";
import { ChevronDown, ExternalLink, MoreHorizontal, Plus, Search, Trash2 } from "lucide-react";
import { toast } from "sonner";
import type { StatusLabel } from "@/db/schema";
import type { LoadedBoard } from "@/lib/boards";
import { cn } from "@/lib/utils";
import {
  addColumnAction,
  addGroupAction,
  addItemAction,
  addStatusLabelAction,
  archiveBoardAction,
  deleteColumnAction,
  deleteGroupAction,
  deleteItemAction,
  moveItemAction,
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

function Cell({ col, value, members, today, save, addLabel }: { col: Column; value: unknown; members: Member[]; today: string; save: (v: string | boolean | null) => void; addLabel: (text: string) => void }) {
  if (col.type === "STATUS") {
    const labels: StatusLabel[] = col.settings.labels ?? [];
    const cur = labels.find((l) => l.id === value);
    return (
      <label className="relative flex h-full min-h-9">
        <span className="pointer-events-none absolute inset-0.5 flex items-center justify-center rounded px-1 text-center text-xs font-medium text-white" style={{ background: cur?.color ?? "#c4c4c4" }}>
          {cur?.label ?? ""}
        </span>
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
        <select value={m?.id ?? ""} aria-label={col.name} onChange={(e) => save(e.target.value || null)} className="min-w-0 flex-1 cursor-pointer truncate bg-transparent py-1 text-sm outline-none">
          <option value="">Nobody</option>
          {members.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </label>
    );
  }
  if (col.type === "DATE") {
    const v = typeof value === "string" ? value : "";
    return <input type="date" value={v} aria-label={col.name} onChange={(e) => save(e.target.value || null)} className={cn("h-full w-full bg-transparent px-1.5 text-sm outline-none", v && v < today && "text-destructive")} />;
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

export function BoardEditor({ data, members, today }: { data: LoadedBoard; members: Member[]; today: string }) {
  const { board, groups, columns, items, cells } = data;
  const [pending, start] = useTransition();
  const [q, setQ] = useState("");
  const [closed, setClosed] = useState<Record<string, boolean>>(() => Object.fromEntries(groups.map((g) => [g.id, g.collapsed])));
  const [newCol, setNewCol] = useState({ name: "", type: "TEXT", open: false });
  const call = (p: Promise<{ error?: string }>, ok?: string) =>
    start(async () => {
      const r = await p;
      if (r.error) toast.error(r.error);
      else if (ok) toast.success(ok);
    });
  const grid = { gridTemplateColumns: `minmax(14rem, 1fr) ${columns.map((c) => (c.type === "CHECKBOX" ? "5.5rem" : c.type === "TEXT" || c.type === "LINK" ? "11rem" : "9rem")).join(" ")} 2.5rem` };
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return items;
    return items.filter((i) => i.name.toLowerCase().includes(needle) || Object.values(cells[i.id] ?? {}).some((v) => typeof v === "string" && v.toLowerCase().includes(needle)));
  }, [items, cells, q]);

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
                <div role="table" className="min-w-max text-sm">
                  <div role="row" className="grid border-b text-xs font-medium text-muted-foreground" style={grid}>
                    <div role="columnheader" className="px-4 py-1.5">Item</div>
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
                  {rows.map((it) => (
                    <div role="row" key={it.id} className="group/row grid border-b border-border/60 last:border-b-0" style={grid}>
                      <div role="cell" className="flex items-center px-2.5">
                        <EditText key={it.name} value={it.name} label="Item" onSave={(v) => call(renameItemAction(board.id, it.id, v))} />
                      </div>
                      {columns.map((c) => (
                        <div role="cell" key={c.id} className="border-l border-border/60">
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
                      <div role="cell" className="flex items-center justify-center border-l border-border/60">
                        <details className="relative">
                          <summary className="cursor-pointer list-none rounded p-1 text-muted-foreground opacity-50 group-hover/row:opacity-100 hover:bg-muted" aria-label="Item menu">
                            <MoreHorizontal className="size-4" />
                          </summary>
                          <div className="absolute right-0 z-20 mt-1 w-52 rounded-xl bg-popover p-1 shadow-pop ring-1 ring-black/[0.08]">
                            {groups.filter((x) => x.id !== g.id).map((x) => (
                              <button key={x.id} type="button" onClick={() => call(moveItemAction(board.id, it.id, x.id), `Moved to ${x.name}`)} className="block w-full truncate rounded-lg px-2.5 py-1.5 text-left text-sm hover:bg-muted">
                                Move to {x.name}
                              </button>
                            ))}
                            <button type="button" onClick={() => call(deleteItemAction(board.id, it.id), "Item deleted")} className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm text-destructive hover:bg-muted">
                              <Trash2 className="size-4" /> Delete item
                            </button>
                          </div>
                        </details>
                      </div>
                    </div>
                  ))}
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const input = e.currentTarget.elements.namedItem("name") as HTMLInputElement;
                      if (!input.value.trim()) return;
                      call(addItemAction(board.id, g.id, input.value.trim()));
                      input.value = "";
                    }}
                    className="flex items-center gap-2 px-3 py-1.5"
                  >
                    <Plus className="size-4 text-muted-foreground" />
                    <input name="name" placeholder="Add item" aria-label={`Add item to ${g.name}`} className="min-w-0 flex-1 bg-transparent py-0.5 text-sm outline-none placeholder:text-muted-foreground" />
                  </form>
                </div>
              </div>
            )}
          </section>
        );
      })}
      {groups.length === 0 && <p className="text-sm text-muted-foreground">No groups yet. Click New group to start.</p>}
    </div>
  );
}
