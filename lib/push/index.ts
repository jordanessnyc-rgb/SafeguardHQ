/**
 * Web push to staff phones and browsers (the installed home-screen app included).
 *
 * Off until the three VAPID settings exist (see docs/RUNBOOK.md "Push notifications"). Sending never
 * throws: a push that fails must not break a webhook, a mail import or someone's save. A device the
 * push service says is gone (404/410) is forgotten.
 */
import { and, eq, inArray, ne, type SQL } from "drizzle-orm";
import { sendNotification } from "web-push";
import { schema as s, type Db, type Tx } from "@/lib/db";

export type PushKind = "texts" | "emails" | "mentions";
export type PushPayload = { title: string; body?: string; url: string; tag?: string };
export type PushDevice = { endpoint: string; keys: { p256dh: string; auth: string } };
/** Delivers one payload to one device. Rejects with `{ statusCode }` like web-push does. */
export type PushTransport = (device: PushDevice, payload: string) => Promise<unknown>;

const PREF = { texts: s.pushSubscriptions.notifyTexts, emails: s.pushSubscriptions.notifyEmails, mentions: s.pushSubscriptions.notifyMentions } as const;

export function pushConfig(): { publicKey: string; privateKey: string; subject: string } | null {
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  if (!publicKey || !privateKey) return null;
  return { publicKey, privateKey, subject: process.env.VAPID_SUBJECT || "mailto:sales@ess-nyc.com" };
}

function defaultTransport(): PushTransport | null {
  const cfg = pushConfig();
  if (!cfg) return null;
  return (device, payload) => sendNotification(device, payload, { vapidDetails: cfg, TTL: 60 * 60 * 12, urgency: "high" });
}

/**
 * Sends to every staff device that has this kind switched on. `userIds` narrows it to those people
 * (omit for the whole team); `exclude` skips one person (the one who caused it). Use a plain connection,
 * not a signed-in user's transaction: people cannot read each other's devices.
 */
export async function sendPush(
  conn: Db | Tx,
  opts: { kind: PushKind; payload: PushPayload; userIds?: string[]; exclude?: string | null; /** Ignore the device's switches (the test button). */ force?: boolean },
  transport: PushTransport | null = defaultTransport(),
): Promise<{ sent: number; removed: number }> {
  const out = { sent: 0, removed: 0 };
  if (!transport || opts.userIds?.length === 0) return out;
  try {
    const where: (SQL | undefined)[] = [opts.force ? undefined : eq(PREF[opts.kind], true), inArray(s.profiles.role, ["OWNER", "VA"])];
    if (opts.userIds) where.push(inArray(s.pushSubscriptions.userId, opts.userIds));
    if (opts.exclude) where.push(ne(s.pushSubscriptions.userId, opts.exclude));
    const devices = await conn
      .select({ id: s.pushSubscriptions.id, endpoint: s.pushSubscriptions.endpoint, p256dh: s.pushSubscriptions.p256dh, auth: s.pushSubscriptions.auth })
      .from(s.pushSubscriptions)
      .innerJoin(s.profiles, eq(s.profiles.userId, s.pushSubscriptions.userId))
      .where(and(...where));
    const body = JSON.stringify(opts.payload);
    const ok: string[] = [];
    const gone: string[] = [];
    await Promise.all(
      devices.map(async (d) => {
        try {
          await transport({ endpoint: d.endpoint, keys: { p256dh: d.p256dh, auth: d.auth } }, body);
          ok.push(d.id);
        } catch (e) {
          const code = (e as { statusCode?: number }).statusCode;
          if (code === 404 || code === 410) gone.push(d.id);
          else console.error("[push] send failed", code ?? (e as Error).message);
        }
      }),
    );
    if (ok.length) await conn.update(s.pushSubscriptions).set({ lastOkAt: new Date() }).where(inArray(s.pushSubscriptions.id, ok));
    if (gone.length) await conn.delete(s.pushSubscriptions).where(inArray(s.pushSubscriptions.id, gone));
    out.sent = ok.length;
    out.removed = gone.length;
  } catch (e) {
    console.error("[push]", (e as Error).message);
  }
  return out;
}
