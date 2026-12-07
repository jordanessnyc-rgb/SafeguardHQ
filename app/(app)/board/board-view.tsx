"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { ChevronDown, Plus } from "lucide-react";
import { toast } from "sonner";
import type { BoardGroup, BoardItem, BoardStatus } from "@/lib/tasks/board";
import { isViolationOutreach, OUTREACH_LABEL } from "@/lib/tasks/outreach";
import { cn } from "@/lib/utils";
import { addBoardItem, updateBoardItem } from "./actions";

const STATUS: Record<BoardStatus, { label: string; cls: string }> = {
  OPEN: { label: "To do", cls: "bg-slate-400 text-white dark:bg-slate-500" },
  IN_PROGRESS: { label: "Working on it", cls: "bg-amber-500 text-white" },
  DONE: { label: "Done", cls: "bg-emerald-600 text-white" },
  CANCELED: { label: "Not needed", cls: "bg-zinc-300 text-zinc-700 dark:bg-zinc-700 dark:text-zinc-200" },
};
const initials = (n: string) => n.split(/\s+/).filter(Boolean).map((w) => w[0]).slice(0, 2).join("").toUpperCase() || "?";
const ymd = (d: Date | null) => (d ? new Date(d).toLocaleDateString("en-CA", { timeZone: "America/New_York" }) : "");

function Row({ item, staff, today, onSave }: { item: BoardItem; staff: { id: string; name: string }[]; today: string; onSave: (id: string, field: "title" | "assignee" | "status" | "dueAt", v: string) => void }) {
  const [title, setTitle] = useState(item.title);
  const person = staff.find((p) => p.id === item.assignee);
  const due = ymd(item.dueAt);
  const late = due && due < today && (item.status === "OPEN" || item.status === "IN_PROGRESS");
  const done = item.status === "DONE" || item.status === "CANCELED";
  return (
    <div role="row" className="grid grid-cols-[minmax(0,1fr)_9.5rem_8.5rem_8.5rem] items-stretch border-t border-border/60 text-sm max-md:grid-cols-[minmax(0,1fr)_7.5rem] max-md:grid-rows-2">
      <div role="cell" className="flex min-w-0 flex-col justify-center px-3 py-1.5 max-md:col-span-2">
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={() => title.trim() !== item.title && onSave(item.id, "title", title)}
          onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          aria-label="Item"
          className={cn("w-full rounded bg-transparent px-1 py-0.5 outline-none hover:bg-muted/60 focus:bg-card focus:ring-1 focus:ring-primary/40", done && "text-muted-foreground line-through")}
        />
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

function AddRow({ group, color }: { group: BoardGroup; color: string }) {
  const [title, setTitle] = useState("");
  const [pending, start] = useTransition();
  const submit = () => {
    if (!title.trim()) return;
    start(async () => {
      const r = await addBoardItem({ title, status: group.add?.status, assignee: group.add && "assignee" in group.add ? group.add.assignee : undefined, dueInDays: group.add?.dueInDays ?? null });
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

export function BoardView({ groups, staff, today }: { groups: BoardGroup[]; staff: { id: string; name: string }[]; today: string }) {
  const [closed, setClosed] = useState<Record<string, boolean>>({ done: true });
  const [, start] = useTransition();
  const save = (id: string, field: "title" | "assignee" | "status" | "dueAt", v: string) =>
    start(async () => {
      const r = await updateBoardItem(id, field, v);
      if (r.error) toast.error(r.error);
    });
  return (
    <div className="space-y-6">
      {groups.map((g) => {
        const isClosed = closed[g.key];
        return (
          <section key={g.key} aria-label={g.title}>
            <button type="button" onClick={() => setClosed((c) => ({ ...c, [g.key]: !c[g.key] }))} className="mb-1.5 flex items-center gap-2 text-left" style={{ color: g.color }}>
              <ChevronDown className={cn("size-4 transition-transform", isClosed && "-rotate-90")} />
              <span className="text-base font-semibold">{g.title}</span>
              <span className="text-xs font-normal text-muted-foreground">{g.items.length} {g.items.length === 1 ? "item" : "items"}</span>
            </button>
            {!isClosed && (
              <div role="table" className="overflow-hidden rounded-lg border border-border/70 bg-card" style={{ boxShadow: `inset 4px 0 0 ${g.color}` }}>
                <div role="row" className="grid grid-cols-[minmax(0,1fr)_9.5rem_8.5rem_8.5rem] text-xs font-medium text-muted-foreground max-md:hidden">
                  <div role="columnheader" className="px-4 py-1.5">Item</div>
                  <div role="columnheader" className="border-l border-border/60 px-2 py-1.5 text-center">Person</div>
                  <div role="columnheader" className="border-l border-border/60 px-2 py-1.5 text-center">Status</div>
                  <div role="columnheader" className="border-l border-border/60 px-2 py-1.5 text-center">Due date</div>
                </div>
                <div style={{ boxShadow: `inset 4px 0 0 ${g.color}` }}>
                  {g.items.map((it) => <Row key={`${it.id}-${it.title}`} item={it} staff={staff} today={today} onSave={save} />)}
                </div>
                {g.add && <AddRow group={g} color={g.color} />}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
