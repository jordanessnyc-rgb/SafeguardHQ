import Link from "next/link";
import { FEATURES } from "@/lib/features";
import { PageHeader } from "@/components/page-header";
import { requireStaff } from "@/lib/auth/session";
import { columnsBoard, GROUP_BY, groupBoard, loadBoard, personBoard, type BoardKind, type GroupBy } from "@/lib/tasks/board";
import { cn } from "@/lib/utils";
import { BoardView, ColumnsView } from "./board-view";

const GROUP_LABEL: Record<GroupBy, string> = { status: "Status", person: "Person", due: "Due date" };

/**
 * A Monday-style to-do workspace (tasks grouped by status, person or due date). Team to-dos shows
 * everything except violation outreach; Violation outreach shows only those (and has no "+ Add item",
 * since a hand-added item wouldn't belong there).
 *
 * Team to-dos only: "By person" shows a button per person — pick one to see just their list (plus any
 * groups they added, like Boards), or "Everyone" for all of them grouped by person. "By due date" is one column per person, most
 * urgent first.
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
  const { items, staff, todoGroups } = await user.db((tx) => loadBoard(tx, { mine: mine ? user.id : undefined, kind }));
  const people = mine ? staff.filter((p) => p.id === user.id) : staff;
  const personParam = typeof sp.person === "string" ? sp.person : undefined;
  const person = kind === "team" && by === "person" && !mine ? (personParam === "nobody" ? "nobody" : staff.find((p) => p.id === personParam)?.id) : undefined;
  const columns = kind === "team" && by === "due";
  let groups = columns
    ? columnsBoard(items, people)
    : person
      ? personBoard(items.filter((i) => (person === "nobody" ? !i.assignee || !staff.some((p) => p.id === i.assignee) : i.assignee === person)), todoGroups, person === "nobody" ? null : person)
      : groupBoard(items, by, people, now);
  if (kind === "outreach") groups = groups.map(({ add: _add, ...g }) => g);
  const href = (o: { by?: GroupBy; who?: "me" | "all"; person?: string | null }) => {
    const p = new URLSearchParams();
    const b = o.by ?? by;
    const w = o.who ?? (mine ? "me" : "all");
    if (b !== (kind === "outreach" ? "due" : "status")) p.set("by", b);
    if (w === "me") p.set("who", "me");
    const per = o.person === undefined ? (o.by && o.by !== by ? undefined : person) : o.person;
    if (b === "person" && per) p.set("person", per);
    return p.size ? `${path}?${p}` : path;
  };
  const today = now.toLocaleDateString("en-CA", { timeZone: "America/New_York" });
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
      {kind === "team" && by === "person" && !mine && (
        <nav aria-label="Whose to-dos" className="mb-5 flex flex-wrap gap-2">
          {[{ id: null as string | null, name: "Everyone" }, ...staff, { id: "nobody", name: "Not assigned" }].map((p) => {
            const on = (person ?? null) === p.id;
            return (
              <Link key={p.id ?? "all"} href={href({ person: p.id })} aria-current={on ? "page" : undefined} className={cn("rounded-full border px-3 py-1 text-sm transition-colors", on ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-muted")}>
                {p.name}
              </Link>
            );
          })}
        </nav>
      )}
      {columns ? (
        <ColumnsView key={`cols-${mine}`} groups={groups} today={today} />
      ) : (
        <BoardView key={`${by}-${mine}-${person ?? ""}`} groups={groups} staff={staff} today={today} groupOwner={person && person !== "nobody" ? person : undefined} />
      )}
    </>
  );
}
