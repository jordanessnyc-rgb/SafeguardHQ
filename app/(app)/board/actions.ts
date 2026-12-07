"use server";

import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { requireStaff } from "@/lib/auth/session";
import { schema as s } from "@/lib/db";
import { fromNyInput } from "@/lib/time";

const status = z.enum(["OPEN", "IN_PROGRESS", "DONE", "CANCELED"]);

function refresh() {
  revalidatePath("/board");
  revalidatePath("/outreach");
  revalidatePath("/tasks");
  revalidatePath("/");
}

/** One field changed in a row of the board (saved as soon as it changes). */
export async function updateBoardItem(id: string, field: "title" | "notes" | "assignee" | "status" | "dueAt", value: string): Promise<{ error?: string }> {
  const user = await requireStaff();
  const taskId = z.uuid().parse(id);
  let set: Partial<typeof s.tasks.$inferInsert>;
  if (field === "title") {
    const t = value.trim();
    if (!t) return { error: "An item needs a name." };
    set = { title: t.slice(0, 300) };
  } else if (field === "notes") set = { description: value.trim().slice(0, 5000) || null };
  else if (field === "assignee") set = { assignee: value ? z.uuid().parse(value) : null };
  else if (field === "status") {
    const st = status.parse(value);
    set = { status: st, completedAt: st === "DONE" ? new Date() : null };
  } else set = { dueAt: value ? fromNyInput(z.string().regex(/^\d{4}-\d{2}-\d{2}$/).parse(value)) : null };
  const rows = await user.db((tx) => tx.update(s.tasks).set(set).where(eq(s.tasks.id, taskId)).returning({ id: s.tasks.id }));
  if (!rows.length) return { error: "That item no longer exists." };
  refresh();
  return {};
}

/**
 * Trash button on a to-do: removes it from Team to-dos and every other task list. It's archived rather
 * than erased (staff can archive; only an owner may hard-delete under RLS), so it can be recovered.
 */
export async function deleteBoardItem(id: string): Promise<{ error?: string }> {
  const user = await requireStaff();
  const taskId = z.uuid().parse(id);
  const rows = await user.db((tx) => tx.update(s.tasks).set({ archivedAt: new Date() }).where(eq(s.tasks.id, taskId)).returning({ id: s.tasks.id }));
  if (!rows.length) return { error: "That item no longer exists." };
  refresh();
  return {};
}

/** "+ Add item" at the bottom of a group. Defaults come from the group (status, person or due date). */
export async function addBoardItem(input: { title: string; assignee?: string | null; status?: string; dueInDays?: number | null }): Promise<{ error?: string }> {
  const user = await requireStaff();
  const title = input.title.trim();
  if (!title) return { error: "Type what needs doing." };
  const st = status.optional().parse(input.status) ?? "OPEN";
  const due = input.dueInDays == null ? null : new Date(Date.now() + z.number().int().min(0).max(365).parse(input.dueInDays) * 86_400_000);
  await user.db((tx) =>
    tx.insert(s.tasks).values({
      title: title.slice(0, 300),
      // Asking someone = picking their group/person; otherwise it's yours.
      assignee: input.assignee === undefined ? user.id : input.assignee ? z.uuid().parse(input.assignee) : null,
      status: st,
      completedAt: st === "DONE" ? new Date() : null,
      dueAt: due ? fromNyInput(due.toLocaleDateString("en-CA", { timeZone: "America/New_York" })) : null,
      source: "MANUAL",
    }),
  );
  refresh();
  return {};
}
