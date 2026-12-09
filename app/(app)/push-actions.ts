"use server";

import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { adminDb, schema as s } from "@/lib/db";
import { requireStaff } from "@/lib/auth/session";
import { pushConfig, sendPush } from "@/lib/push";

const Prefs = z.object({ texts: z.boolean(), emails: z.boolean(), mentions: z.boolean() });
const Device = z.object({
  // Push services are always https; nothing else is ever a real subscription.
  endpoint: z.url().max(2000).refine((u) => u.startsWith("https://"), "Not a push address."),
  keys: z.object({ p256dh: z.string().min(10).max(300), auth: z.string().min(10).max(100) }),
});
export type PushPrefs = z.infer<typeof Prefs>;

/** Remembers this device for the signed-in staff member (or updates what it wants to hear about). */
export async function savePushDevice(device: unknown, prefs: unknown, userAgent: string): Promise<{ ok: boolean; error?: string }> {
  const user = await requireStaff();
  if (!pushConfig()) return { ok: false, error: "Push notifications aren't set up on the server yet." };
  const d = Device.safeParse(device);
  const p = Prefs.safeParse(prefs);
  if (!d.success || !p.success) return { ok: false, error: "This browser didn't give a usable push address." };
  const values = { userId: user.id, endpoint: d.data.endpoint, p256dh: d.data.keys.p256dh, auth: d.data.keys.auth, userAgent: userAgent.slice(0, 300), notifyTexts: p.data.texts, notifyEmails: p.data.emails, notifyMentions: p.data.mentions };
  // A device belongs to whoever is signed in on it now: drop it from any earlier account first.
  // (Service connection: nobody can see another person's devices through their own sign-in.)
  await adminDb().delete(s.pushSubscriptions).where(eq(s.pushSubscriptions.endpoint, values.endpoint));
  await user.db((tx) => tx.insert(s.pushSubscriptions).values(values));
  return { ok: true };
}

export async function removePushDevice(endpoint: string): Promise<{ ok: boolean }> {
  const user = await requireStaff();
  await user.db((tx) => tx.delete(s.pushSubscriptions).where(and(eq(s.pushSubscriptions.endpoint, String(endpoint)), eq(s.pushSubscriptions.userId, user.id))));
  return { ok: true };
}

/** What this device is set to, or null when the server doesn't know it (e.g. it was removed elsewhere). */
export async function pushDeviceState(endpoint: string): Promise<PushPrefs | null> {
  const user = await requireStaff();
  const [row] = await user.db((tx) => tx.select().from(s.pushSubscriptions).where(and(eq(s.pushSubscriptions.endpoint, String(endpoint)), eq(s.pushSubscriptions.userId, user.id))));
  return row ? { texts: row.notifyTexts, emails: row.notifyEmails, mentions: row.notifyMentions } : null;
}

/** Sends a test to every device of the signed-in person. */
export async function sendTestPush(): Promise<{ ok: boolean; sent: number }> {
  const user = await requireStaff();
  const db = adminDb();
  const res = await sendPush(db, { kind: "mentions", force: true, userIds: [user.id], payload: { title: "ESS CRM notifications are on", body: "This is a test. New texts, missed calls and mentions will show up like this.", url: "/", tag: "test" } });
  return { ok: res.sent > 0, sent: res.sent };
}
