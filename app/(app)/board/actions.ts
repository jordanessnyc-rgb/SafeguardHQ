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
export async function updateBoardItem(id: string, field: "title" | "notes" | "assignee" | "status" | "dueAt" | "group", value: string): Promise<{ error?: string }> {
  const user = await requireStaff();
  const taskId = z.uuid().parse(id);
  let set: Partial<typeof s.tasks.$inferInsert>;
  if (field === "title") {
    const t = value.trim();
    if (!t) return { error: "An item needs a name." };
    set = { title: t.slice(0, 300) };
  } else if (field === "group") set = { todoGroupId: value ? z.uuid().parse(value) : null };
  else if (field === "notes") set = { description: value.trim().slice(0, 5000) || null };
  else if (field === "assignee") set = { assignee: value ? z.uuid().parse(value) : null };
  else if (field === "status") {
    const st = status.parse(value);
    // "Not needed" removes the to-do (archived, same as the trash button) so it doesn't linger in Done.
    set = { status: st, completedAt: st === "DONE" ? new Date() : null, ...(st === "CANCELED" ? { archivedAt: new Date() } : {}) };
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
export async function addBoardItem(input: { title: string; assignee?: string | null; status?: string; dueInDays?: number | null; groupId?: string | null }): Promise<{ error?: string }> {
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
      todoGroupId: input.groupId ? z.uuid().parse(input.groupId) : null,
    }),
  );
  refresh();
  return {};
}

const GROUP_COLORS = ["#579bfc", "#a25ddc", "#00c875", "#fdab3d", "#e2445c", "#66ccff", "#7f5347", "#ff158a"];

/** "+ Add group" on a person's list (Team to-dos → By person → name). */
export async function addTodoGroup(ownerId: string, name: string): Promise<{ error?: string }> {
  const user = await requireStaff();
  const owner = z.uuid().parse(ownerId);
  const n = name.trim();
  if (!n) return { error: "Give the group a name." };
  await user.db(async (tx) => {
    const existing = await tx.select({ id: s.todoGroups.id }).from(s.todoGroups).where(eq(s.todoGroups.ownerId, owner));
    await tx.insert(s.todoGroups).values({ ownerId: owner, name: n.slice(0, 80), color: GROUP_COLORS[existing.length % GROUP_COLORS.length], position: existing.length + 1 });
  });
  refresh();
  return {};
}

export async function renameTodoGroup(id: string, name: string): Promise<{ error?: string }> {
  const user = await requireStaff();
  const n = name.trim();
  if (!n) return { error: "A group needs a name." };
  await user.db((tx) => tx.update(s.todoGroups).set({ name: n.slice(0, 80) }).where(eq(s.todoGroups.id, z.uuid().parse(id))));
  refresh();
  return {};
}

/** Deleting a group keeps its to-dos: they go back to the person's main list. */
export async function deleteTodoGroup(id: string): Promise<{ error?: string }> {
  const user = await requireStaff();
  await user.db((tx) => tx.delete(s.todoGroups).where(eq(s.todoGroups.id, z.uuid().parse(id))));
  refresh();
  return {};
}
