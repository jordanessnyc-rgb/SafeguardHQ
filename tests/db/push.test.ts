/**
 * Push notifications: who gets a push, what it says (AIRnyc messages reveal nothing), device clean-up,
 * and RLS (a person can only see and change their own devices).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import * as s from "@/db/schema";
import { sendPush, type PushDevice } from "@/lib/push";
import { inboundPayload, notifyInbound, pushNewNotifications } from "@/lib/push/notify";
import { assignConversation } from "@/lib/team/inbox";
import { createUser, hasTestDb, pgError, setupTestDb, type TestDb, type TestUser } from "../helpers/db";

const now = new Date("2026-12-09T15:00:00Z");
const base = { id: "11111111-1111-4111-8111-111111111111", direction: "INBOUND" as const, sensitive: false, airnycCaseId: null, contactId: null, fromAddress: "+17185550100", toAddress: "+19293051232", subject: null, body: "Is the inspector still coming at 10?", callStatus: "received", groupKey: null, occurredAt: new Date(now.getTime() - 60_000) };

describe("what a push says (no database)", () => {
  it("names the sender and shows the start of a text", () => {
    const p = inboundPayload({ ...base, type: "SMS" }, "Sam Sample", now)!;
    expect(p.kind).toBe("texts");
    expect(p.payload.title).toBe("Text from Sam Sample");
    expect(p.payload.body).toBe("Is the inspector still coming at 10?");
    expect(p.payload.url).toBe("/inbox?ch=phone&c=p%3A%2B17185550100");
  });
  it("says nothing about an AIRnyc message: no name, number or text", () => {
    for (const a of [{ ...base, type: "SMS" as const, sensitive: true }, { ...base, type: "EMAIL_IN" as const, fromAddress: "member@example.test", subject: "My asthma", airnycCaseId: "22222222-2222-4222-8222-222222222222" }]) {
      const text = JSON.stringify(inboundPayload(a, "Maria Member", now)!.payload);
      expect(text).toContain("New protected message");
      for (const secret of ["Maria", "Member", "5550100", "inspector", "asthma", "member@example.test"]) expect(text).not.toContain(secret);
    }
  });
  it("only missed calls notify; outbound and old messages never do", () => {
    expect(inboundPayload({ ...base, type: "CALL", callStatus: "completed" }, null, now)).toBeNull();
    expect(inboundPayload({ ...base, type: "CALL", callStatus: "missed" }, null, now)!.payload.title).toBe("Missed call from (718) 555-0100");
    expect(inboundPayload({ ...base, type: "SMS", direction: "OUTBOUND" }, null, now)).toBeNull();
    // Mail being imported from the past (a first sync, a history import) isn't news.
    expect(inboundPayload({ ...base, type: "EMAIL_IN", occurredAt: new Date(now.getTime() - 3 * 3600_000) }, null, now)).toBeNull();
  });
  it("an email shows its subject, not its body", () => {
    const p = inboundPayload({ ...base, type: "EMAIL_IN", fromAddress: "Dana <dana@example.test>", subject: "Quote for 100 Sample Ave", body: "Please see the attached price list." }, null, now)!;
    expect(p.kind).toBe("emails");
    expect(p.payload).toMatchObject({ title: "Email from dana@example.test", body: "Quote for 100 Sample Ave" });
  });
});

describe.skipIf(!hasTestDb)("push devices", () => {
  let t: TestDb;
  let owner: TestUser;
  let va: TestUser;
  let sub: TestUser;
  const sent: { endpoint: string; payload: { title: string } }[] = [];
  const transport = async (d: PushDevice, payload: string) => {
    if (d.endpoint.includes("gone")) throw Object.assign(new Error("gone"), { statusCode: 410 });
    sent.push({ endpoint: d.endpoint, payload: JSON.parse(payload) });
  };
  const device = (userId: string, name: string, prefs: Partial<typeof s.pushSubscriptions.$inferInsert> = {}) => ({ userId, endpoint: `https://push.example.test/${name}`, p256dh: "p".repeat(40), auth: "a".repeat(20), ...prefs });

  beforeAll(async () => {
    t = await setupTestDb();
    owner = await createUser(t, "OWNER");
    va = await createUser(t, "VA");
    sub = await createUser(t, "SUB");
    await owner.as((tx) => tx.insert(s.pushSubscriptions).values([device(owner.id, "owner-phone"), device(owner.id, "owner-gone")]));
    await va.as((tx) => tx.insert(s.pushSubscriptions).values(device(va.id, "va-phone", { notifyEmails: true })));
  });
  afterAll(async () => t?.close());

  it("RLS: you see and change only your own devices; subcontractors have no access", async () => {
    expect((await va.as((tx) => tx.select().from(s.pushSubscriptions))).map((d) => d.userId)).toEqual([va.id]);
    expect(await va.as((tx) => tx.delete(s.pushSubscriptions).where(eq(s.pushSubscriptions.userId, owner.id)).returning())).toEqual([]);
    expect(await pgError(va.as((tx) => tx.insert(s.pushSubscriptions).values(device(owner.id, "planted"))))).toMatch(/row-level security/);
    expect(await sub.as((tx) => tx.select().from(s.pushSubscriptions))).toEqual([]);
    expect(await pgError(sub.as((tx) => tx.insert(s.pushSubscriptions).values(device(sub.id, "sub-phone"))))).toMatch(/row-level security/);
  });

  it("sends by switch, skips the person who caused it, and forgets dead devices", async () => {
    sent.length = 0;
    // Emails: only the VA has them switched on.
    expect(await sendPush(t.db, { kind: "emails", payload: { title: "e", url: "/" } }, transport)).toEqual({ sent: 1, removed: 0 });
    expect(sent.map((x) => x.endpoint)).toEqual(["https://push.example.test/va-phone"]);
    sent.length = 0;
    const res = await sendPush(t.db, { kind: "texts", payload: { title: "t", url: "/" }, exclude: va.id }, transport);
    expect(res).toEqual({ sent: 1, removed: 1 });
    expect(sent.map((x) => x.endpoint)).toEqual(["https://push.example.test/owner-phone"]);
    expect((await t.db.select().from(s.pushSubscriptions)).map((d) => d.endpoint).sort()).toEqual(["https://push.example.test/owner-phone", "https://push.example.test/va-phone"]);
    // Not configured (no keys): nothing is sent and nothing throws.
    expect(await sendPush(t.db, { kind: "texts", payload: { title: "t", url: "/" } }, null)).toEqual({ sent: 0, removed: 0 });
  });

  it("a new text goes to the whole team, or only to whoever the conversation is assigned to", async () => {
    const [a] = await t.db.insert(s.activities).values({ type: "SMS", direction: "INBOUND", fromAddress: "+13475550111", toAddress: "+19293051232", body: "Is Tuesday still good?", occurredAt: new Date(), triageStatus: "PENDING" }).returning();
    sent.length = 0;
    await notifyInbound(t.db, a.id, transport);
    expect(sent.map((x) => x.endpoint).sort()).toEqual(["https://push.example.test/owner-phone", "https://push.example.test/va-phone"]);
    expect(sent[0].payload.title).toBe("Text from (347) 555-0111");

    const since = new Date();
    await owner.as((tx) => assignConversation(tx, { activity: a, assignee: va.id, actor: { id: owner.id, name: "Jordan" } }));
    sent.length = 0;
    await notifyInbound(t.db, a.id, transport);
    expect(sent.map((x) => x.endpoint)).toEqual(["https://push.example.test/va-phone"]);

    // …and the assignment itself reached the VA as a "mentions" push.
    sent.length = 0;
    expect(await pushNewNotifications(t.db, { actorId: owner.id, since }, transport)).toBe(1);
    expect(sent).toMatchObject([{ endpoint: "https://push.example.test/va-phone", payload: { title: "Jordan assigned you a text conversation" } }]);
  });
});
