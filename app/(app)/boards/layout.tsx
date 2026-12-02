import Link from "next/link";
import type { ReactNode } from "react";
import { Lock, Plus, SquareKanban } from "lucide-react";
import { requireStaff } from "@/lib/auth/session";
import { listBoards } from "@/lib/boards";
import { BoardNavLink } from "./board-nav-link";

/** How a board stands, from its first Status column: one bar split by label (hover for % and count). */
function ProgressBar({ parts }: { parts: { label: string; color: string; n: number }[] }) {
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

/** Workspaces → Boards: the board list on the left (like Monday's), the open board on the right. */
export default async function BoardsLayout({ children }: { children: ReactNode }) {
  const user = await requireStaff();
  const boards = await user.db((tx) => listBoards(tx));
  return (
    <div className="grid gap-4 lg:grid-cols-[15rem_minmax(0,1fr)]">
      <nav aria-label="Boards" className="panel h-fit space-y-0.5 p-2 lg:sticky lg:top-4">
        <div className="flex items-center justify-between px-2 py-1.5">
          <span className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Boards</span>
          <Link href="/boards" aria-label="New board" title="New board" className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground">
            <Plus className="size-4" />
          </Link>
        </div>
        {boards.length === 0 && <p className="px-2 py-1 text-xs text-muted-foreground">No boards yet.</p>}
        {boards.map((b) => (
          <BoardNavLink key={b.id} href={`/boards/${b.id}`}>
            <SquareKanban className="size-4 shrink-0 self-start text-muted-foreground" />
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1">
                <span className="truncate">{b.name}</span>
                {b.ownerOnly && <Lock className="size-3 shrink-0 text-muted-foreground" aria-label="Owner only" />}
              </span>
              {b.progress.length > 0 && <ProgressBar parts={b.progress} />}
            </span>
          </BoardNavLink>
        ))}
      </nav>
      <div className="min-w-0">{children}</div>
    </div>
  );
}
