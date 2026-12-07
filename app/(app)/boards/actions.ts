"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { eq, inArray, or } from "drizzle-orm";
import { z } from "zod";
import { requireStaff } from "@/lib/auth/session";
import { schema as s } from "@/lib/db";
import { safeAction, type ActionState } from "@/lib/actions";
import { addColumn, addGroup, addItem, addStatusLabel, addSubitem, COLUMN_TYPES, createBoard, reorderBoards, setCell } from "@/lib/boards";

const id = z.uuid();
const name = (max = 200) => z.string().trim().min(1, "Give it a name.").max(max);
type R = { error?: string };
const run = async (fn: () => Promise<unknown>, boardId?: string): Promise<R> => {
  try {
    await fn();
    if (boardId) revalidatePath(`/boards/${boardId}`);
    revalidatePath("/boards", "layout");
    return {};
  } catch (e) {
    return { error: e instanceof z.ZodError ? (e.issues[0]?.message ?? "Check what you typed.") : e instanceof Error ? e.message : "Something went wrong." };
  }
};

export async function createBoardAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireStaff();
  let newId = "";
  const res = await safeAction(async () => {
    const v = z.object({ name: name(), template: z.string().max(40), ownerOnly: z.string().optional() }).parse(Object.fromEntries(form));
    if (v.ownerOnly === "on" && user.role !== "OWNER") throw new Error("Only the owner can make an owner-only board.");
    const b = await user.db((tx) => createBoard(tx, { name: v.name, templateKey: v.template, ownerOnly: v.ownerOnly === "on" }));
    newId = b.id;
    return { ok: true };
  });
  if (newId) {
    revalidatePath("/boards", "layout");
    redirect(`/boards/${newId}`);
  }
  return res;
}

export async function renameBoardAction(boardId: string, value: string): Promise<R> {
  const user = await requireStaff();
  return run(() => user.db((tx) => tx.update(s.boards).set({ name: name().parse(value), updatedAt: new Date() }).where(eq(s.boards.id, id.parse(boardId)))), boardId);
}

/** Drag-to-reorder in the board list: `ids` is the list the viewer sees, in its new order. */
export async function reorderBoardsAction(ids: string[]): Promise<R> {
  const user = await requireStaff();
  return run(() => user.db((tx) => reorderBoards(tx, z.array(id).max(500).parse(ids))));
}

export async function archiveBoardAction(boardId: string) {
  const user = await requireStaff();
  await user.db((tx) => tx.update(s.boards).set({ archivedAt: new Date() }).where(eq(s.boards.id, id.parse(boardId))));
  revalidatePath("/boards", "layout");
  redirect("/boards");
}

/** "Add item" row: the item and, in the same step, whatever cells were filled in on that row. */
export async function addItemAction(boardId: string, groupId: string, value: string, cells: Record<string, string | boolean | null> = {}): Promise<R> {
  const user = await requireStaff();
  return run(
    () =>
      user.db(async (tx) => {
        const item = await addItem(tx, id.parse(groupId), name(300).parse(value));
        for (const [columnId, v] of Object.entries(cells)) if (v !== null && v !== "" && v !== false) await setCell(tx, item.id, id.parse(columnId), v, user.id);
      }),
    boardId,
  );
}
export async function renameItemAction(boardId: string, itemId: string, value: string): Promise<R> {
  const user = await requireStaff();
  return run(() => user.db((tx) => tx.update(s.boardItems).set({ name: name(300).parse(value), updatedAt: new Date() }).where(eq(s.boardItems.id, id.parse(itemId)))), boardId);
}
export async function moveItemAction(boardId: string, itemId: string, groupId: string): Promise<R> {
  const user = await requireStaff();
  return run(() => user.db((tx) => tx.update(s.boardItems).set({ groupId: id.parse(groupId), updatedAt: new Date() }).where(withSubitems([id.parse(itemId)]))), boardId);
}
export async function deleteItemAction(boardId: string, itemId: string): Promise<R> {
  const user = await requireStaff();
  return run(() => user.db((tx) => tx.update(s.boardItems).set({ archivedAt: new Date() }).where(withSubitems([id.parse(itemId)]))), boardId);
}
/** "Add subitem" under an item, with whatever cells were filled in on that row. */
export async function addSubitemAction(boardId: string, parentId: string, value: string, cells: Record<string, string | boolean | null> = {}): Promise<R> {
  const user = await requireStaff();
  return run(
    () =>
      user.db(async (tx) => {
        const item = await addSubitem(tx, id.parse(parentId), name(300).parse(value));
        for (const [columnId, v] of Object.entries(cells)) if (v !== null && v !== "" && v !== false) await setCell(tx, item.id, id.parse(columnId), v, user.id);
      }),
    boardId,
  );
}
export async function setCellAction(boardId: string, itemId: string, columnId: string, value: string | boolean | null): Promise<R> {
  const user = await requireStaff();
  return run(() => user.db((tx) => setCell(tx, id.parse(itemId), id.parse(columnId), value, user.id)), boardId);
}

export async function addGroupAction(boardId: string, value: string): Promise<R> {
  const user = await requireStaff();
  return run(() => user.db((tx) => addGroup(tx, id.parse(boardId), name(120).parse(value))), boardId);
}
export async function renameGroupAction(boardId: string, groupId: string, value: string): Promise<R> {
  const user = await requireStaff();
  return run(() => user.db((tx) => tx.update(s.boardGroups).set({ name: name(120).parse(value) }).where(eq(s.boardGroups.id, id.parse(groupId)))), boardId);
}
export async function recolorGroupAction(boardId: string, groupId: string, color: string): Promise<R> {
  const user = await requireStaff();
  return run(() => user.db((tx) => tx.update(s.boardGroups).set({ color: z.string().regex(/^#[0-9a-f]{6}$/i).parse(color) }).where(eq(s.boardGroups.id, id.parse(groupId)))), boardId);
}
export async function deleteGroupAction(boardId: string, groupId: string): Promise<R> {
  const user = await requireStaff();
  return run(() => user.db((tx) => tx.delete(s.boardGroups).where(eq(s.boardGroups.id, id.parse(groupId)))), boardId);
}

export async function addColumnAction(boardId: string, value: string, type: string): Promise<R> {
  const user = await requireStaff();
  return run(() => user.db((tx) => addColumn(tx, id.parse(boardId), name(80).parse(value), z.enum(COLUMN_TYPES).parse(type))), boardId);
}
export async function renameColumnAction(boardId: string, columnId: string, value: string): Promise<R> {
  const user = await requireStaff();
  return run(() => user.db((tx) => tx.update(s.boardColumns).set({ name: name(80).parse(value) }).where(eq(s.boardColumns.id, id.parse(columnId)))), boardId);
}
export async function deleteColumnAction(boardId: string, columnId: string): Promise<R> {
  const user = await requireStaff();
  return run(() => user.db((tx) => tx.delete(s.boardColumns).where(eq(s.boardColumns.id, id.parse(columnId)))), boardId);
}
export async function addStatusLabelAction(boardId: string, columnId: string, text: string, color: string): Promise<R> {
  const user = await requireStaff();
  return run(() => user.db((tx) => addStatusLabel(tx, id.parse(columnId), name(40).parse(text), z.string().regex(/^#[0-9a-f]{6}$/i).parse(color))), boardId);
}

// ---- Bulk actions on selected items (checkboxes) ----
const ids = z.array(z.uuid()).min(1).max(500);
/** The items and their subitems (a subitem moves and is deleted with its item). */
const withSubitems = (itemIds: string[]) => or(inArray(s.boardItems.id, itemIds), inArray(s.boardItems.parentItemId, itemIds));

export async function bulkSetCellAction(boardId: string, itemIds: string[], columnId: string, value: string | null): Promise<R> {
  const user = await requireStaff();
  return run(
    () =>
      user.db(async (tx) => {
        for (const itemId of ids.parse(itemIds)) await setCell(tx, itemId, id.parse(columnId), value, user.id);
      }),
    boardId,
  );
}
export async function bulkMoveAction(boardId: string, itemIds: string[], groupId: string): Promise<R> {
  const user = await requireStaff();
  return run(() => user.db((tx) => tx.update(s.boardItems).set({ groupId: id.parse(groupId), updatedAt: new Date() }).where(withSubitems(ids.parse(itemIds)))), boardId);
}
export async function bulkDeleteAction(boardId: string, itemIds: string[]): Promise<R> {
  const user = await requireStaff();
  return run(() => user.db((tx) => tx.update(s.boardItems).set({ archivedAt: new Date() }).where(withSubitems(ids.parse(itemIds)))), boardId);
}
