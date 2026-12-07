import { TodoBoardPage } from "../board/todo-page";

export const metadata = { title: "Violation outreach" };

/** Workspaces → Violation outreach: the nightly "New violations at … — draft outreach" to-dos, on their own. */
export default function OutreachPage({ searchParams }: PageProps<"/outreach">) {
  return (
    <TodoBoardPage
      kind="outreach"
      path="/outreach"
      title="Violation outreach"
      description={(open) => `New HPD/DOB violations found overnight at properties where ESS has a client. Reach out to the owner or manager and offer help; nothing is sent automatically. Pick who does it and change status or due date right in the row. ${open} open.`}
      searchParams={searchParams}
    />
  );
}
