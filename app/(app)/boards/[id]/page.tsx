import { notFound } from "next/navigation";
import { requireStaff } from "@/lib/auth/session";
import { loadBoard } from "@/lib/boards";
import { teamMembers } from "@/lib/team/inbox";
import { BoardEditor } from "./board-editor";

/** One board: groups of items with the board's own columns, all edited in place. */
export default async function BoardPage({ params }: PageProps<"/boards/[id]">) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const user = await requireStaff();
  const data = await user.db(async (tx) => {
    const b = await loadBoard(tx, id);
    return b && { ...b, members: await teamMembers(tx) };
  });
  if (!data) notFound();
  return <BoardEditor data={data} members={data.members.map((m) => ({ id: m.id, name: m.name }))} today={new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" })} />;
}
