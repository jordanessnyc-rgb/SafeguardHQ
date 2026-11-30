"use server";

import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { requireStaff } from "@/lib/auth/session";
import { schema as s } from "@/lib/db";
import { formObject, optionalUuid, safeAction, type ActionState } from "@/lib/actions";
import { addMessageNote, addMessageTask } from "@/lib/inbox/side";
import { fromNyInput } from "@/lib/time";

/** Internal note on the open message (stays inside the team). */
export async function addMessageNoteAction(activityId: string, _prev: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireStaff();
  const res = await safeAction(async () => {
    const body = z.string().trim().min(1, "Write a note first.").max(10000).parse(String(form.get("body") ?? ""));
    await user.db((tx) => addMessageNote(tx, z.uuid().parse(activityId), body, user.id));
    return { ok: true, message: "Note added." };
  });
  revalidatePath("/inbox");
  return res;
}

const taskSchema = z.object({
  title: z.string().trim().min(1, "Give the task a title.").max(300),
  dueAt: z.string().optional().transform((v) => (v ? fromNyInput(v) : undefined)),
  assignee: optionalUuid,
});

/** Task from the open message: linked to its contact/job, assigned to you unless you pick someone. */
export async function addMessageTaskAction(activityId: string, _prev: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireStaff();
  const res = await safeAction(async () => {
    const v = taskSchema.parse(formObject(form));
    await user.db((tx) => addMessageTask(tx, z.uuid().parse(activityId), { title: v.title, dueAt: v.dueAt, assignee: v.assignee ?? user.id }));
    return { ok: true, message: "Task added." };
  });
  revalidatePath("/inbox");
  revalidatePath("/tasks");
  return res;
}

/** Tick a task done (or open again) from the message. */
export async function toggleTaskDoneAction(id: string, done: boolean) {
  const user = await requireStaff();
  await user.db((tx) => tx.update(s.tasks).set({ status: done ? "DONE" : "OPEN", completedAt: done ? new Date() : null }).where(eq(s.tasks.id, z.uuid().parse(id))));
  revalidatePath("/inbox");
  revalidatePath("/tasks");
}
