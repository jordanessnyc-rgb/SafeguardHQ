"use client";

import Link from "next/link";
import { Fragment, useState, useTransition } from "react";
import { ChevronDown, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import type { BoardGroup, BoardItem, BoardStatus } from "@/lib/tasks/board";
import { isViolationOutreach, OUTREACH_LABEL } from "@/lib/tasks/outreach";
import { cn } from "@/lib/utils";
import { addBoardItem, addTodoGroup, deleteBoardItem, deleteTodoGroup, renameTodoGroup, updateBoardItem } from "./actions";

const STATUS: Record<BoardStatus, { label: string; cls: string }> = {
  OPEN: { label: "To do", cls: "bg-slate-400 text-white dark:bg-slate-500" },
  IN_PROGRESS: { label: "Working on it", cls: "bg-amber-500 text-white" },
  DONE: { label: "Done", cls: "bg-emerald-600 text-white" },
  CANCELED: { label: "Not needed", cls: "bg-zinc-300 text-zinc-700 dark:bg-zinc-700 dark:text-zinc-200" },
};
type Field = "title" | "notes" | "assignee" | "status" | "dueAt" | "group";
type MoveTarget = { id: string; name: string };

/** Trash can on a to-do. Asks first, then removes it from the list. */
function DeleteButton({ item, className }: { item: BoardItem; className?: string }) {
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      aria-label={`Delete "${item.title}"`}
      title="Delete"
      onClick={() => {
        if (!window.confirm(`Delete this to-do?\n\n"${item.title}"`)) return;
        start(async () => {
          const r = await deleteBoardItem(item.id);
          if (r.error) toast.error(r.error);
          else toast.success("To-do deleted.");
        });
      }}
      className={cn("shrink-0 rounded p-1 text-muted-foreground/60 hover:bg-destructive/10 hover:text-destructive disabled:opacity-50", className)}
    >
      <Trash2 className="size-3.5" />
    </button>
  );
}
const initials = (n: string) => n.split(/\s+/).filter(Boolean).map((w) => w[0]).slice(0, 2).join("").toUpperCase() || "?";
const ymd = (d: Date | null) => (d ? new Date(d).toLocaleDateString("en-CA", { timeZone: "America/New_York" }) : "");

function Row({ item, staff, today, onSave, moveTargets }: { item: BoardItem; staff: { id: string; name: string }[]; today: string; onSave: (id: string, field: Field, v: string) => void; moveTargets?: MoveTarget[] }) {
  const [title, setTitle] = useState(item.title);
  const person = staff.find((p) => p.id === item.assignee);
  const due = ymd(item.dueAt);
  const late = due && due < today && (item.status === "OPEN" || item.status === "IN_PROGRESS");
  const done = item.status === "DONE" || item.status === "CANCELED";
  return (
    <div role="row" className="grid grid-cols-[minmax(0,1fr)_9.5rem_8.5rem_8.5rem] items-stretch border-t border-border/60 text-sm max-md:grid-cols-[minmax(0,1fr)_7.5rem] max-md:grid-rows-2">
      <div role="cell" className="group/row flex min-w-0 flex-col justify-center px-3 py-1.5 max-md:col-span-2">
        <div className="flex items-center gap-1">
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={() => title.trim() !== item.title && onSave(item.id, "title", title)}
          onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          aria-label="Item"
          className={cn("w-full rounded bg-transparent px-1 py-0.5 outline-none hover:bg-muted/60 focus:bg-card focus:ring-1 focus:ring-primary/40", done && "text-muted-foreground line-through")}
        />
        <DeleteButton item={item} className="md:opacity-0 md:group-hover/row:opacity-100 md:focus-visible:opacity-100" />
        </div>
        {moveTargets && moveTargets.length > 1 && (
          <label className="flex items-center gap-1 px-1 text-[11px] text-muted-foreground">
            Group
            <select value={item.groupId && moveTargets.some((t) => t.id === item.groupId) ? item.groupId : ""} onChange={(e) => onSave(item.id, "group", e.target.value)} aria-label="Move to group" className="cursor-pointer rounded bg-transparent py-0.5 text-[11px] outline-none hover:bg-muted/60">
              {moveTargets.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </label>
        )}
        {(item.jobNumber || item.contactName || item.propertyAddress || item.source !== "MANUAL") && (
          <span className="flex flex-wrap items-center gap-x-2 px-1 text-[11px] text-muted-foreground">
            {item.jobId && <Link href={`/jobs/${item.jobId}`} className="font-mono text-primary hover:underline">{item.jobNumber}</Link>}
            {item.contactId && item.contactName && <Link href={`/contacts/${item.contactId}`} className="hover:underline">{item.contactName}</Link>}
            {item.propertyId && item.propertyAddress && <Link href={`/properties/${item.propertyId}`} className="hover:underline">{item.propertyAddress}</Link>}
            {isViolationOutreach(item) ? (
              <span className="rounded-full bg-[#bb3354]/10 px-1.5 py-px font-medium text-[#bb3354] dark:bg-[#bb3354]/25 dark:text-[#ff8fa8]">{OUTREACH_LABEL}</span>
            ) : (
              item.source !== "MANUAL" && <span>auto-created</span>
            )}
          </span>
        )}
        <Notes item={item} onSave={onSave} />
      </div>
      <label role="cell" className="relative flex items-center gap-2 border-l border-border/60 px-2 max-md:border-l-0">
        <span aria-hidden className={cn("flex size-6 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold", person ? "bg-primary/15 text-primary" : "border border-dashed border-muted-foreground/50 text-muted-foreground")}>{person ? initials(person.name) : "+"}</span>
        <select value={item.assignee ?? ""} onChange={(e) => onSave(item.id, "assignee", e.target.value)} aria-label="Person" className="min-w-0 flex-1 cursor-pointer truncate bg-transparent py-1.5 text-sm outline-none">
          <option value="">Nobody</option>
          {staff.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </label>
      <label role="cell" className="relative flex border-l border-border/60 max-md:row-start-2">
        <span className={cn("pointer-events-none absolute inset-0 m-0.5 flex items-center justify-center rounded text-xs font-medium", STATUS[item.status].cls)}>{STATUS[item.status].label}</span>
        <select value={item.status} onChange={(e) => onSave(item.id, "status", e.target.value)} aria-label="Status" className="h-full w-full cursor-pointer opacity-0">
          {(Object.keys(STATUS) as BoardStatus[]).map((k) => <option key={k} value={k}>{STATUS[k].label}</option>)}
        </select>
      </label>
      <label role="cell" className="flex items-center border-l border-border/60 px-2 max-md:row-start-2">
        <input type="date" value={due} onChange={(e) => onSave(item.id, "dueAt", e.target.value)} aria-label="Due date" className={cn("w-full bg-transparent py-1.5 text-sm outline-none", late ? "font-medium text-destructive" : !due && "text-muted-foreground")} />
      </label>
    </div>
  );
}

/** Notes for a to-do: a small box that grows as you type and saves when you click away. */
function Notes({ item, onSave }: { item: BoardItem; onSave: (id: string, field: Field, v: string) => void }) {
  const [notes, setNotes] = useState(item.notes ?? "");
  return (
    <textarea
      value={notes}
      onChange={(e) => setNotes(e.target.value)}
      onBlur={() => notes.trim() !== (item.notes ?? "").trim() && onSave(item.id, "notes", notes)}
      placeholder="Add notes…"
      aria-label="Notes"
      rows={1}
      className="field-sizing-content w-full resize-none rounded bg-transparent px-1 py-0.5 text-xs text-muted-foreground outline-none placeholder:text-muted-foreground/60 hover:bg-muted/60 focus:bg-card focus:text-foreground focus:ring-1 focus:ring-primary/40"
    />
  );
}

/** One to-do as a card in a person's column (Team to-dos → By due date). */
function Card({ item, today, onSave }: { item: BoardItem; today: string; onSave: (id: string, field: Field, v: string) => void }) {
  const [title, setTitle] = useState(item.title);
  const due = ymd(item.dueAt);
  const late = due && due < today;
  return (
    <li className={cn("group/card rounded-md border bg-card p-2 shadow-xs", late && "border-destructive/40")}>
      <div className="flex items-center gap-1">
      <input
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onBlur={() => title.trim() !== item.title && onSave(item.id, "title", title)}
        onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
        aria-label="Item"
        className="w-full rounded bg-transparent px-1 py-0.5 text-sm font-medium outline-none hover:bg-muted/60 focus:ring-1 focus:ring-primary/40"
      />
      <DeleteButton item={item} className="md:opacity-0 md:group-hover/card:opacity-100 md:focus-visible:opacity-100" />
      </div>
      {(item.jobNumber || item.contactName || item.propertyAddress) && (
        <span className="flex flex-wrap gap-x-2 px-1 text-[11px] text-muted-foreground">
          {item.jobId && <Link href={`/jobs/${item.jobId}`} className="font-mono text-primary hover:underline">{item.jobNumber}</Link>}
          {item.contactId && item.contactName && <Link href={`/contacts/${item.contactId}`} className="hover:underline">{item.contactName}</Link>}
          {item.propertyId && item.propertyAddress && <Link href={`/properties/${item.propertyId}`} className="hover:underline">{item.propertyAddress}</Link>}
        </span>
      )}
      <Notes item={item} onSave={onSave} />
      <div className="mt-1 flex items-center gap-2">
        <label className="relative h-7 flex-1">
          <span className={cn("pointer-events-none absolute inset-0 flex items-center justify-center rounded text-xs font-medium", STATUS[item.status].cls)}>{STATUS[item.status].label}</span>
          <select value={item.status} onChange={(e) => onSave(item.id, "status", e.target.value)} aria-label="Status" className="h-full w-full cursor-pointer opacity-0">
            {(Object.keys(STATUS) as BoardStatus[]).map((k) => <option key={k} value={k}>{STATUS[k].label}</option>)}
          </select>
        </label>
        <input type="date" value={due} onChange={(e) => onSave(item.id, "dueAt", e.target.value)} aria-label="Due date" className={cn("h-7 rounded border bg-transparent px-1 text-xs outline-none", late ? "font-medium text-destructive" : !due && "text-muted-foreground")} />
      </div>
    </li>
  );
}

/** Team to-dos → By due date: one column per person, most urgent at the top. */
export function ColumnsView({ groups, today }: { groups: BoardGroup[]; today: string }) {
  const [, start] = useTransition();
  const save = (id: string, field: Field, v: string) =>
    start(async () => {
      const r = await updateBoardItem(id, field, v);
      if (r.error) toast.error(r.error);
    });
  return (
    <div className="-mx-4 overflow-x-auto px-4 pb-2">
      <div className="grid auto-cols-[minmax(16rem,1fr)] grid-flow-col gap-3">
        {groups.map((g) => (
          <section key={g.key} aria-label={g.title} className="flex min-w-0 flex-col rounded-lg border border-border/70 bg-muted/30" style={{ boxShadow: `inset 0 4px 0 ${g.color}` }}>
            <h2 className="flex items-center gap-2 px-3 pb-1.5 pt-3 text-sm font-semibold" style={{ color: g.color }}>
              {g.title}
              <span className="text-xs font-normal text-muted-foreground">{g.items.length}</span>
            </h2>
            <ol className="flex-1 space-y-2 px-2 pb-2">
              {g.items.map((it) => <Card key={`${it.id}-${it.title}`} item={it} today={today} onSave={save} />)}
              {g.items.length === 0 && <li className="px-1 py-2 text-xs text-muted-foreground">Nothing due.</li>}
            </ol>
            {g.add && <AddRow group={g} color={g.color} />}
          </section>
        ))}
      </div>
    </div>
  );
}

function AddRow({ group, color }: { group: BoardGroup; color: string }) {
  const [title, setTitle] = useState("");
  const [pending, start] = useTransition();
  const submit = () => {
    if (!title.trim()) return;
    start(async () => {
      const r = await addBoardItem({ title, status: group.add?.status, assignee: group.add && "assignee" in group.add ? group.add.assignee : undefined, dueInDays: group.add?.dueInDays ?? null, groupId: group.add?.groupId ?? null });
      if (r.error) toast.error(r.error);
      else setTitle("");
    });
  };
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      className="flex items-center gap-2 border-t border-border/60 px-3 py-1.5"
      style={{ boxShadow: `inset 4px 0 0 ${color}55` }}
    >
      <Plus className="size-4 text-muted-foreground" />
      <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Add item" aria-label={`Add item to ${group.title}`} disabled={pending} className="min-w-0 flex-1 bg-transparent py-0.5 text-sm outline-none placeholder:text-muted-foreground" />
      {title.trim() && <button type="submit" disabled={pending} className="rounded bg-primary px-2 py-0.5 text-xs font-medium text-primary-foreground">{pending ? "Adding…" : "Add"}</button>}
    </form>
  );
}

/** Name of a group someone made: click to rename, trash to delete (its to-dos go back to the main list). */
function GroupHeader({ g, closed, onToggle }: { g: BoardGroup; closed: boolean; onToggle: () => void }) {
  const [name, setName] = useState(g.title);
  const [pending, start] = useTransition();
  const tg = g.todoGroup!;
  return (
    <div className="group/gh mb-1.5 flex items-center gap-2" style={{ color: g.color }}>
      <button type="button" onClick={onToggle} aria-label={closed ? `Open ${g.title}` : `Close ${g.title}`}>
        <ChevronDown className={cn("size-4 transition-transform", closed && "-rotate-90")} />
      </button>
      <input
        value={name}
        onChange={(e) => setName(e.target.value)}
        onBlur={() => name.trim() !== g.title && start(async () => { const r = await renameTodoGroup(tg.id, name); if (r.error) { toast.error(r.error); setName(g.title); } })}
        onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
        aria-label="Group name"
        className="field-sizing-content min-w-16 rounded bg-transparent px-1 text-base font-semibold outline-none hover:bg-muted/60 focus:bg-card focus:ring-1 focus:ring-primary/40"
      />
      <span className="text-xs font-normal text-muted-foreground">{g.items.length} {g.items.length === 1 ? "item" : "items"}</span>
      <button
        type="button"
        disabled={pending}
        title="Delete group"
        aria-label={`Delete group ${g.title}`}
        onClick={() => {
          if (!window.confirm(`Delete the group "${g.title}"?\n\nIts to-dos are kept and move back to the main list.`)) return;
          start(async () => {
            const r = await deleteTodoGroup(tg.id);
            if (r.error) toast.error(r.error);
          });
        }}
        className="rounded p-1 text-muted-foreground/60 hover:bg-destructive/10 hover:text-destructive md:opacity-0 md:group-hover/gh:opacity-100 md:focus-visible:opacity-100"
      >
        <Trash2 className="size-3.5" />
      </button>
    </div>
  );
}

/** "+ Add group" under a person's list. */
function AddGroup({ ownerId }: { ownerId: string }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [pending, start] = useTransition();
  if (!open)
    return (
      <button type="button" onClick={() => setOpen(true)} className="flex items-center gap-1.5 rounded-md border border-dashed px-3 py-2 text-sm text-muted-foreground hover:bg-muted hover:text-foreground">
        <Plus className="size-4" /> Add group
      </button>
    );
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const r = await addTodoGroup(ownerId, name);
          if (r.error) toast.error(r.error);
          else {
            setName("");
            setOpen(false);
          }
        });
      }}
      className="flex items-center gap-2"
    >
      <input autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setOpen(false)} placeholder="Group name, e.g. Calls to make" aria-label="New group name" disabled={pending} className="w-64 rounded-md border bg-card px-3 py-1.5 text-sm outline-none focus:ring-1 focus:ring-primary/40" />
      <button type="submit" disabled={pending || !name.trim()} className="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground disabled:opacity-50">{pending ? "Adding…" : "Add group"}</button>
      <button type="button" onClick={() => setOpen(false)} className="text-sm text-muted-foreground hover:text-foreground">Cancel</button>
    </form>
  );
}

export function BoardView({ groups, staff, today, groupOwner }: { groups: BoardGroup[]; staff: { id: string; name: string }[]; today: string; /** Set on one person's list: enables "+ Add group" and moving to-dos between groups. */ groupOwner?: string }) {
  const [closed, setClosed] = useState<Record<string, boolean>>({ done: true });
  const [, start] = useTransition();
  const save = (id: string, field: Field, v: string) =>
    start(async () => {
      const r = await updateBoardItem(id, field, v);
      if (r.error) toast.error(r.error);
    });
  const moveTargets: MoveTarget[] | undefined = groupOwner
    ? groups.filter((g) => g.key === "main" || g.todoGroup).map((g) => ({ id: g.todoGroup?.id ?? "", name: g.title }))
    : undefined;
  return (
    <div className="space-y-6">
      {groups.map((g) => {
        const isClosed = closed[g.key];
        const toggle = () => setClosed((c) => ({ ...c, [g.key]: !c[g.key] }));
        return (
          <Fragment key={g.key}>
          {groupOwner && g.key === "done" && <AddGroup ownerId={groupOwner} />}
          <section aria-label={g.title}>
            {g.todoGroup ? (
              <GroupHeader key={g.title} g={g} closed={!!isClosed} onToggle={toggle} />
            ) : (
              <button type="button" onClick={toggle} className="mb-1.5 flex items-center gap-2 text-left" style={{ color: g.color }}>
                <ChevronDown className={cn("size-4 transition-transform", isClosed && "-rotate-90")} />
                <span className="text-base font-semibold">{g.title}</span>
                <span className="text-xs font-normal text-muted-foreground">{g.items.length} {g.items.length === 1 ? "item" : "items"}</span>
              </button>
            )}
            {!isClosed && (
              <div role="table" className="overflow-hidden rounded-lg border border-border/70 bg-card" style={{ boxShadow: `inset 4px 0 0 ${g.color}` }}>
                <div role="row" className="grid grid-cols-[minmax(0,1fr)_9.5rem_8.5rem_8.5rem] text-xs font-medium text-muted-foreground max-md:hidden">
                  <div role="columnheader" className="px-4 py-1.5">Item</div>
                  <div role="columnheader" className="border-l border-border/60 px-2 py-1.5 text-center">Person</div>
                  <div role="columnheader" className="border-l border-border/60 px-2 py-1.5 text-center">Status</div>
                  <div role="columnheader" className="border-l border-border/60 px-2 py-1.5 text-center">Due date</div>
                </div>
                <div style={{ boxShadow: `inset 4px 0 0 ${g.color}` }}>
                  {g.items.map((it) => <Row key={`${it.id}-${it.title}`} item={it} staff={staff} today={today} onSave={save} moveTargets={g.key === "done" ? undefined : moveTargets} />)}
                </div>
                {g.add && <AddRow group={g} color={g.color} />}
              </div>
            )}
          </section>
          </Fragment>
        );
      })}
    </div>
  );
}
