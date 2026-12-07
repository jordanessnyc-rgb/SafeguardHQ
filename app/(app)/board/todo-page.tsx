import Link from "next/link";
import { FEATURES } from "@/lib/features";
import { PageHeader } from "@/components/page-header";
import { requireStaff } from "@/lib/auth/session";
import { GROUP_BY, groupBoard, loadBoard, type BoardKind, type GroupBy } from "@/lib/tasks/board";
import { cn } from "@/lib/utils";
import { BoardView } from "./board-view";

const GROUP_LABEL: Record<GroupBy, string> = { status: "Status", person: "Person", due: "Due date" };

/**
 * A Monday-style to-do workspace (tasks grouped by status, person or due date). Team to-dos shows
 * everything except violation outreach; Violation outreach shows only those (and has no "+ Add item",
 * since a hand-added item wouldn't belong there).
 */
export async function TodoBoardPage({ kind, path, title, description, searchParams }: {
  kind: BoardKind;
  path: string;
  title: string;
  description: (open: number) => string;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireStaff();
  const sp = await searchParams;
  const by: GroupBy = GROUP_BY.find((g) => g === sp.by) ?? (kind === "outreach" ? "due" : "status");
  const mine = sp.who === "me";
  const now = new Date();
  const { items, staff } = await user.db((tx) => loadBoard(tx, { mine: mine ? user.id : undefined, kind }));
  let groups = groupBoard(items, by, mine ? staff.filter((p) => p.id === user.id) : staff, now);
  if (kind === "outreach") groups = groups.map(({ add: _add, ...g }) => g);
  const href = (o: { by?: GroupBy; who?: "me" | "all" }) => {
    const p = new URLSearchParams();
    const b = o.by ?? by;
    const w = o.who ?? (mine ? "me" : "all");
    if (b !== (kind === "outreach" ? "due" : "status")) p.set("by", b);
    if (w === "me") p.set("who", "me");
    return p.size ? `${path}?${p}` : path;
  };
  const open = items.filter((i) => i.status === "OPEN" || i.status === "IN_PROGRESS").length;

  return (
    <>
      <PageHeader title={title} description={description(open)} />
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <nav aria-label="Group by" className="seg flex">
          {GROUP_BY.map((g) => (
            <Link key={g} href={href({ by: g })} aria-current={by === g ? "page" : undefined} className={cn("seg-item text-xs", by === g && "seg-on")}>
              By {GROUP_LABEL[g].toLowerCase()}
            </Link>
          ))}
        </nav>
        <nav aria-label="Whose" className="seg flex">
          <Link href={href({ who: "all" })} aria-current={!mine ? "page" : undefined} className={cn("seg-item text-xs", !mine && "seg-on")}>Everyone</Link>
          <Link href={href({ who: "me" })} aria-current={mine ? "page" : undefined} className={cn("seg-item text-xs", mine && "seg-on")}>Mine</Link>
        </nav>
        {kind === "team" && FEATURES.allTasksPage && <Link href="/tasks" className="ml-auto text-xs text-muted-foreground underline hover:text-foreground">Classic task list</Link>}
      </div>
      <BoardView key={`${by}-${mine}`} groups={groups} staff={staff} today={now.toLocaleDateString("en-CA", { timeZone: "America/New_York" })} />
    </>
  );
}
