/** Worker mail loop pieces: UIDVALIDITY/last-UID tracking and the 15-minute health alert. */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import MailComposer from "nodemailer/lib/mail-composer";
import type { ImapFlow } from "imapflow";
import * as s from "@/db/schema";
import { backfillEmailHtml, loadState, processNew, processSent } from "@/worker/mail";
import { mailHealthCheck } from "@/worker/health";
import { hasTestDb, setupTestDb, type TestDb } from "../helpers/db";

const cfg = { user: "crm@ess-nyc.com", password: "x", imapHost: "h", imapPort: 993, smtpHost: "h", smtpPort: 465, smtpSecure: true, sentFolder: "Sent", appendToSent: false, readSent: true, allowSelfSigned: false };
const mail = (n: number) =>
  new MailComposer({ from: `p${n}@example.com`, to: cfg.user, subject: `hello ${n}`, text: "hi", messageId: `<w${n}@test>` }).compile().build();

function fakeImap(uidValidity: bigint, uidNext: number, messages: { uid: number; source: Buffer }[]) {
  return {
    mailbox: { uidValidity, uidNext },
    getMailboxLock: vi.fn(async () => ({ release: () => undefined })),
    fetchAll: vi.fn(async (range: string) => {
      const from = Number(range.split(":")[0]);
      const hits = messages.filter((m) => m.uid >= from);
      // IMAP "N:*" returns the last message even when N > max UID.
      return hits.length ? hits : messages.slice(-1);
    }),
  } as unknown as ImapFlow;
}

describe.skipIf(!hasTestDb)("worker mail loop", () => {
  let t: TestDb;
  const deps = () => ({ db: t.db, cfg, storage: { upload: async () => undefined }, drive: null });
  beforeAll(async () => {
    process.env.AIRNYC_ENCRYPTION_KEY ??= randomBytes(32).toString("base64");
    t = await setupTestDb();
  });
  afterAll(async () => t?.close());

  it("first connect starts from 'now' instead of importing the whole inbox", async () => {
    const n = await processNew(fakeImap(BigInt(7), 101, [{ uid: 100, source: await mail(100) }]), deps());
    expect(n).toBe(0);
    expect(await loadState(t.db, cfg.user)).toMatchObject({ uidValidity: "7", lastUid: 100 });
  });

  it("imports only messages after the last UID, once", async () => {
    const msgs = [
      { uid: 100, source: await mail(100) },
      { uid: 101, source: await mail(101) },
      { uid: 102, source: await mail(102) },
    ];
    expect(await processNew(fakeImap(BigInt(7), 103, msgs), deps())).toBe(2);
    expect(await processNew(fakeImap(BigInt(7), 103, msgs), deps())).toBe(0); // "*" returns uid 102 again → filtered
    expect((await loadState(t.db, cfg.user))?.lastUid).toBe(102);
    const acts = await t.db.select().from(s.activities);
    expect(acts.map((a) => a.externalId).sort()).toEqual(["<w101@test>", "<w102@test>"]);
  });

  it("a UIDVALIDITY change resets the cursor without re-importing", async () => {
    expect(await processNew(fakeImap(BigInt(8), 5, [{ uid: 4, source: await mail(101) }]), deps())).toBe(0);
    expect(await loadState(t.db, cfg.user)).toMatchObject({ uidValidity: "8", lastUid: 4 });
  });

  it("health: alerts Jordan by SMS after 15 min without a sync, then suppresses for an hour", async () => {
    const [line] = await t.db.insert(s.phoneLines).values({ quoPhoneNumberId: "PN1", number: "+19293051232", label: "ESS", lineKey: "ESS_MAIN" }).returning();
    await t.db.update(s.settings).set({ healthAlertPhone: "+19175550000", healthAlertLineId: line.id });
    const sendSms = vi.fn(async () => ({ id: "AC1" }));
    const quo = { sendSms } as never;
    const now = new Date();
    expect(await mailHealthCheck(t.db, cfg.user, quo, now)).toBe("ok"); // just synced above

    await t.db.update(s.mailSyncState).set({ lastOkAt: new Date(now.getTime() - 20 * 60_000) }).where(eq(s.mailSyncState.mailbox, cfg.user));
    expect(await mailHealthCheck(t.db, cfg.user, quo, now)).toBe("alerted");
    expect(sendSms).toHaveBeenCalledWith(expect.objectContaining({ from: "PN1", to: "+19175550000" }));
    expect(await mailHealthCheck(t.db, cfg.user, quo, new Date(now.getTime() + 10 * 60_000))).toBe("suppressed");
    expect(await mailHealthCheck(t.db, cfg.user, quo, new Date(now.getTime() + 61 * 60_000))).toBe("alerted");
  });

  it("health: no false alarm right after the worker starts (15-minute grace)", async () => {
    await t.db.update(s.mailSyncState).set({ lastOkAt: null, lastAlertAt: null, lastError: null });
    const sendSms = vi.fn(async () => ({ id: "AC0" }));
    const start = new Date();
    expect(await mailHealthCheck(t.db, cfg.user, { sendSms } as never, new Date(start.getTime() + 60_000), start)).toBe("ok");
    expect(await mailHealthCheck(t.db, cfg.user, { sendSms } as never, new Date(start.getTime() + 16 * 60_000), start)).toBe("alerted");
  });

  it("an empty poll still refreshes lastOkAt (keeps the health check quiet on slow days)", async () => {
    await t.db.update(s.mailSyncState).set({ lastOkAt: new Date(Date.now() - 3600_000) });
    const st = await loadState(t.db, cfg.user);
    await processNew(fakeImap(BigInt(Number(st!.uidValidity)), st!.lastUid + 1, []), deps());
    expect((await loadState(t.db, cfg.user))!.lastOkAt!.getTime()).toBeGreaterThan(Date.now() - 10_000);
  });

  it("health: an IMAP auth failure alerts even if the last sync was recent", async () => {
    await t.db.update(s.mailSyncState).set({ lastOkAt: new Date(), lastAlertAt: null, lastError: "IMAP authentication failed" });
    const sendSms = vi.fn(async () => ({ id: "AC2" }));
    expect(await mailHealthCheck(t.db, cfg.user, { sendSms } as never)).toBe("alerted");
  });

  it("backfill: finds older imports in INBOX by Message-ID and adds their HTML and sender names", async () => {
    const html = (n: number) =>
      new MailComposer({ from: `Pat ${n} <p${n}@example.com>`, to: cfg.user, subject: `old ${n}`, text: "hi", html: `<p>hello <b>${n}</b></p>`, messageId: `<old${n}@test>` }).compile().build();
    const old = (n: number) => ({ type: "EMAIL_IN" as const, channelLine: cfg.user, externalId: `<old${n}@test>`, subject: `old ${n}`, body: "hi", raw: { headers: { from: "[object Object]" } }, occurredAt: new Date(Date.now() - 86_400_000) });
    // old1 was marked by the first (INBOX-only) version and must be looked for again.
    const [found, gone, airnyc] = await t.db
      .insert(s.activities)
      .values([{ ...old(1), raw: { headers: {}, backfill: "not-in-inbox" } }, old(2), { ...old(3), sensitive: true }, { ...old(4), raw: { headers: {}, backfill: "not-found" } }])
      .returning({ id: s.activities.id });
    const deleted = (await t.db.select({ id: s.activities.id }).from(s.activities).where(eq(s.activities.externalId, "<old4@test>")))[0];
    const sources: Record<number, Buffer> = { 41: await html(1), 9: await html(4) };
    // old1 was moved to "Clients" after it arrived, old4 was deleted (Trash); Drafts is never read.
    const folders: Record<string, { uid: number; messageId: string }[]> = {
      INBOX: [{ uid: 42, messageId: "<unrelated@test>" }],
      Clients: [{ uid: 41, messageId: "<old1@test>" }],
      Trash: [{ uid: 9, messageId: "<old4@test>" }],
      Drafts: [{ uid: 3, messageId: "<old2@test>" }],
    };
    let open = "INBOX";
    const client = {
      list: vi.fn(async () => [
        { path: "INBOX", flags: new Set(), specialUse: "\\Inbox" },
        { path: "Clients", flags: new Set() },
        { path: "Trash", flags: new Set(), specialUse: "\\Trash" },
        { path: "Drafts", flags: new Set(), specialUse: "\\Drafts" },
        { path: "[Folders]", flags: new Set(["\\Noselect"]) },
      ]),
      getMailboxLock: vi.fn(async (path: string) => ((open = path), { release: () => undefined })),
      mailboxOpen: vi.fn(async (path: string) => void (open = path)),
      search: vi.fn(async () => folders[open].map((m) => m.uid)),
      fetchAll: vi.fn(async (uids: number[], q: { envelope?: boolean; source?: boolean }) =>
        folders[open].filter((m) => uids.includes(m.uid)).map((m) => (q.envelope ? { uid: m.uid, envelope: { messageId: m.messageId } } : { uid: m.uid, source: sources[m.uid] })),
      ),
    } as unknown as ImapFlow;
    expect(await backfillEmailHtml(client, deps())).toBe(3); // the AIRnyc row is never touched
    expect(await backfillEmailHtml(client, deps())).toBe(0); // nothing left: no endless loop
    expect(open).toBe("INBOX"); // the listener's folder is selected again
    expect(vi.mocked(client.getMailboxLock).mock.calls.map((c) => c[0])).not.toContain("Drafts");
    const rows = new Map((await t.db.select().from(s.activities)).map((r) => [r.id, r]));
    expect(rows.get(found.id)!.bodyHtml).toContain("<b>1</b>");
    expect(rows.get(found.id)!.raw).toMatchObject({ email: { from: { name: "Pat 1", address: "p1@example.com" } } });
    expect(rows.get(gone.id)!.raw).toMatchObject({ backfill: "missing" });
    expect(rows.get(deleted.id)!.bodyHtml).toContain("<b>4</b>");
    expect(rows.get(gone.id)!.bodyHtml).toBeNull();
    expect(rows.get(airnyc.id)!.bodyHtml).toBeNull();
    expect(rows.get(airnyc.id)!.raw).not.toHaveProperty("email");
  });
});

describe.skipIf(!hasTestDb)("a team member's own mailbox: Sent folder", () => {
  let t: TestDb;
  const andrea = { ...cfg, user: "andrea@ess-nyc.com" };
  const deps = () => ({ db: t.db, cfg: andrea, storage: { upload: async () => undefined }, drive: null, primary: false });
  const sentMail = (n: number, subject = `quote ${n}`) =>
    new MailComposer({ from: andrea.user, to: `client${n}@example.com`, subject, text: "Name: Pat\nEmail: pat@example.com\nPhone: 7185550100", messageId: `<s${n}@test>` }).compile().build();
  beforeAll(async () => {
    process.env.AIRNYC_ENCRYPTION_KEY ??= randomBytes(32).toString("base64");
    t = await setupTestDb();
  });
  afterAll(async () => t?.close());

  it("imports mail she wrote in Titan as outbound, with its own cursor, and never as a website lead", async () => {
    const opened: string[] = [];
    const client = (uidNext: number, msgs: { uid: number; source: Buffer }[]) => {
      const c = fakeImap(BigInt(3), uidNext, msgs) as unknown as { mailbox: Record<string, unknown>; mailboxOpen: unknown };
      c.mailbox.path = "INBOX";
      c.mailboxOpen = vi.fn(async (p: string) => void (opened.push(p), (c.mailbox.path = p)));
      return c as unknown as ImapFlow;
    };
    expect(await processSent(client(11, [{ uid: 10, source: await sentMail(10) }]), deps())).toBe(0); // starts from now
    const msgs = [
      { uid: 10, source: await sentMail(10) },
      { uid: 11, source: await sentMail(11) },
      { uid: 12, source: await sentMail(12, "FW: New Contact Form Submission - Mold") },
    ];
    expect(await processSent(client(13, msgs), deps())).toBe(2);
    expect(opened.slice(-2)).toEqual(["Sent", "INBOX"]); // back on INBOX for IDLE
    expect(await loadState(t.db, andrea.user, "Sent")).toMatchObject({ lastUid: 12 });
    expect(await loadState(t.db, andrea.user)).toBeUndefined(); // INBOX cursor untouched
    const acts = await t.db.select().from(s.activities);
    expect(acts.map((a) => [a.externalId, a.type, a.direction, a.channelLine]).sort()).toEqual([
      ["<s11@test>", "EMAIL_OUT", "OUTBOUND", andrea.user],
      ["<s12@test>", "EMAIL_OUT", "OUTBOUND", andrea.user],
    ]);
    expect(await t.db.select().from(s.jobs)).toHaveLength(0);
  });
});
