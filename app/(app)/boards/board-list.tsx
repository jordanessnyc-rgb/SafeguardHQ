"use client";

import { useRef, useState, useTransition, type KeyboardEvent, type PointerEvent } from "react";
import { GripVertical, Lock, SquareKanban } from "lucide-react";
import { toast } from "sonner";
import type { BoardProgress } from "@/lib/boards";
import { cn } from "@/lib/utils";
import { reorderBoardsAction } from "./actions";
import { BoardNavLink } from "./board-nav-link";

type Board = { id: string; name: string; ownerOnly: boolean; progress: BoardProgress };

/** How a board stands, from its first Status column: one bar split by label (hover for % and count). */
function ProgressBar({ parts }: { parts: BoardProgress }) {
  const total = parts.reduce((n, p) => n + p.n, 0);
  const pct = (n: number) => Math.round((n / total) * 100);
  return (
    <span className="mt-1 flex h-1.5 w-full overflow-hidden rounded-full" aria-label={parts.map((p) => `${p.label} ${pct(p.n)}%`).join(", ")}>
      {parts.map((p) => (
        <span key={p.label} title={`${p.label}: ${pct(p.n)}% (${p.n})`} style={{ background: p.color, width: `${(p.n / total) * 100}%` }} />
      ))}
    </span>
  );
}

const move = <T,>(list: T[], from: number, to: number) => {
  const next = [...list];
  const [x] = next.splice(from, 1);
  next.splice(to, 0, x);
  return next;
};

/**
 * The board list on the left. Drag a board by its handle (mouse or finger) to change the order; the
 * order is shared by the team. With the keyboard, focus the handle and use the up/down arrows.
 */
export function BoardList({ boards }: { boards: Board[] }) {
  // While a drag (or its save) is in flight, show our own order; afterwards the server's list is the truth.
  const [local, setLocal] = useState<Board[] | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [, start] = useTransition();
  const rows = useRef(new Map<string, HTMLDivElement>());
  const list = local ?? boards;
  const before = useRef<string[]>([]);

  const save = (next: Board[]) => {
    const ids = next.map((b) => b.id);
    if (ids.join() === before.current.join()) return setLocal(null);
    start(async () => {
      const r = await reorderBoardsAction(ids);
      if (r.error) toast.error(r.error);
      setLocal(null);
    });
  };

  const onPointerDown = (e: PointerEvent<HTMLButtonElement>, id: string) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    before.current = list.map((b) => b.id);
    setLocal(list);
    setDragging(id);
  };
  const onPointerMove = (e: PointerEvent<HTMLButtonElement>) => {
    if (!dragging || !local) return;
    const from = local.findIndex((b) => b.id === dragging);
    // The row under the pointer: past the middle of a row means "take its place".
    let to = from;
    local.forEach((b, i) => {
      const r = rows.current.get(b.id)?.getBoundingClientRect();
      if (r && e.clientY >= r.top && e.clientY <= r.bottom) to = i;
    });
    if (to !== from) setLocal(move(local, from, to));
  };
  const onPointerUp = () => {
    if (!dragging || !local) return;
    setDragging(null);
    save(local);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const to = e.key === "ArrowUp" ? i - 1 : e.key === "ArrowDown" ? i + 1 : -1;
    if (to < 0 || to >= list.length) return;
    e.preventDefault();
    before.current = list.map((b) => b.id);
    const next = move(list, i, to);
    setLocal(next);
    save(next);
    requestAnimationFrame(() => document.getElementById(`board-handle-${list[i].id}`)?.focus());
  };

  return (
    <>
      {list.map((b, i) => (
        <div
          key={b.id}
          ref={(el) => {
            if (el) rows.current.set(b.id, el);
            else rows.current.delete(b.id);
          }}
          className={cn("group/board flex items-start rounded-lg", dragging === b.id && "bg-muted shadow-sm ring-1 ring-border")}
        >
          <button
            type="button"
            id={`board-handle-${b.id}`}
            aria-label={`Move ${b.name} (drag, or use the up and down arrows)`}
            title="Drag to reorder"
            onPointerDown={(e) => onPointerDown(e, b.id)}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onKeyDown={(e) => onKeyDown(e, i)}
            className={cn(
              "mt-1.5 -mr-1.5 shrink-0 touch-none rounded p-0.5 text-muted-foreground opacity-0 hover:bg-muted group-hover/board:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-60",
              dragging === b.id ? "cursor-grabbing opacity-100" : "cursor-grab",
            )}
          >
            <GripVertical className="size-3.5" />
          </button>
          <div className="min-w-0 flex-1">
            <BoardNavLink href={`/boards/${b.id}`}>
              <SquareKanban className="size-4 shrink-0 self-start text-muted-foreground" />
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1">
                  <span className="truncate">{b.name}</span>
                  {b.ownerOnly && <Lock className="size-3 shrink-0 text-muted-foreground" aria-label="Owner only" />}
                </span>
                {b.progress.length > 0 && <ProgressBar parts={b.progress} />}
              </span>
            </BoardNavLink>
          </div>
        </div>
      ))}
    </>
  );
}
