"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireStaff } from "@/lib/auth/session";
import { setRead, toggleStar } from "@/lib/inbox/flags";

const ids = z.array(z.uuid()).max(200);

/** Star / un-star a message for the person clicking. */
export async function toggleStarAction(id: string) {
  const user = await requireStaff();
  await user.db((tx) => toggleStar(tx, user.id, z.uuid().parse(id)));
  revalidatePath("/inbox");
}

/** "Mark as unread" on the open message, then back to the list (so it isn't re-read by opening it). */
export async function markUnreadAction(id: string, back: string) {
  const user = await requireStaff();
  await user.db((tx) => setRead(tx, user.id, [z.uuid().parse(id)], false));
  revalidatePath("/inbox");
  redirect(back.startsWith("/inbox") ? back : "/inbox");
}

/** "Mark all as read" for the messages shown in the list. */
export async function markAllReadAction(form: FormData) {
  const user = await requireStaff();
  const list = ids.parse(form.getAll("id").map(String));
  await user.db((tx) => setRead(tx, user.id, list, true));
  revalidatePath("/inbox");
}
