import { FEATURES } from "@/lib/features";
import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { requireStaff } from "@/lib/auth/session";
import { GROUP_BY, groupBoard, loadBoard, type GroupBy } from "@/lib/tasks/board";
import { cn } from "@/lib/utils";
import { BoardView } from "./board-view";

export const metadata = { title: "Team to-dos" };
const GROUP_LABEL: Record<GroupBy, string> = { status: "Status", person: "Person", due: "Due date" };

/** Workspaces → Team to-dos: the team's to-do list, Monday-style (tasks grouped by status, person or due date). */
export default async function BoardPage({ searchParams }: PageProps<"/board">) {
  const user = await requireStaff();
  const sp = await searchParams;
  const by: GroupBy = GROUP_BY.find((g) => g === sp.by) ?? "status";
  const mine = sp.who === "me";
  const now = new Date();
  const { items, staff } = await user.db((tx) => loadBoard(tx, { mine: mine ? user.id : undefined }));
  const groups = groupBoard(items, by, mine ? staff.filter((p) => p.id === user.id) : staff, now);
  const href = (o: { by?: GroupBy; who?: "me" | "all" }) => {
    const p = new URLSearchParams();
    const b = o.by ?? by;
    const w = o.who ?? (mine ? "me" : "all");
    if (b !== "status") p.set("by", b);
    if (w === "me") p.set("who", "me");
    return p.size ? `/board?${p}` : "/board";
  };
  const open = items.filter((i) => i.status === "OPEN" || i.status === "IN_PROGRESS").length;

  return (
    <>
      <PageHeader title="Team to-dos" description={`The team's to-do list. Add an item at the bottom of any group, pick who does it, and change status or due date right in the row: changes save by themselves. ${open} open.`} />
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
        {FEATURES.allTasksPage && <Link href="/tasks" className="ml-auto text-xs text-muted-foreground underline hover:text-foreground">Classic task list</Link>}
      </div>
      <BoardView key={`${by}-${mine}`} groups={groups} staff={staff} today={now.toLocaleDateString("en-CA", { timeZone: "America/New_York" })} />
    </>
  );
}
