import { TodoBoardPage } from "./todo-page";

export const metadata = { title: "Team to-dos" };

/** Workspaces → Team to-dos: the team's to-do list, Monday-style (tasks grouped by status, person or due date). */
export default function BoardPage({ searchParams }: PageProps<"/board">) {
  return (
    <TodoBoardPage
      kind="team"
      path="/board"
      title="Team to-dos"
      description={(open) => `The team's to-do list. Add an item at the bottom of any group, pick who does it, add notes, and change status or due date right in the row: changes save by themselves. ${open} open.`}
      searchParams={searchParams}
    />
  );
}
