import { PageHeader } from "@/components/page-header";
import { requireStaff } from "@/lib/auth/session";
import { TEMPLATES } from "@/lib/boards";
import { NewBoardForm } from "./new-board-form";

export const metadata = { title: "Boards" };

/** Boards home: make a new board, blank or from a template. */
export default async function BoardsPage() {
  const user = await requireStaff();
  return (
    <>
      <PageHeader title="New board" description="Boards are for anything the team tracks: to-do lists, report pipelines, client lists, applications. Pick a starting point; you can rename, add columns and groups afterwards." />
      <NewBoardForm templates={TEMPLATES.map((t) => ({ key: t.key, name: t.name, description: t.description, columns: t.columns.map((c) => c.name) }))} isOwner={user.role === "OWNER"} />
    </>
  );
}
