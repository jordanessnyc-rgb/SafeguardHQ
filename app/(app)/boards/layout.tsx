import Link from "next/link";
import type { ReactNode } from "react";
import { Plus } from "lucide-react";
import { requireStaff } from "@/lib/auth/session";
import { listBoards } from "@/lib/boards";
import { BoardList } from "./board-list";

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
        <BoardList boards={boards} />
      </nav>
      <div className="min-w-0">{children}</div>
    </div>
  );
}
