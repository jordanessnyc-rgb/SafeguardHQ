/** Messages: per-person Unread / Read / Starred kept in activities.raw (no new table). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import * as s from "@/db/schema";
import { isStarred, isUnread, setRead, showWhere, toggleStar } from "@/lib/inbox/flags";
import { createUser, hasTestDb, setupTestDb, type TestDb, type TestUser } from "../helpers/db";

describe.skipIf(!hasTestDb)("inbox read/star flags", () => {
  let t: TestDb;
  let andrea: TestUser;
  let ruvie: TestUser;
  let fresh: string, old: string, sent: string;
  const ago = (days: number) => new Date(Date.now() - days * 86_400_000);

  beforeAll(async () => {
    t = await setupTestDb();
    andrea = await createUser(t, "VA");
    ruvie = await createUser(t, "VA");
    const rows = await t.db
      .insert(s.activities)
      .values([
        { type: "EMAIL_IN", direction: "INBOUND", subject: "fresh", occurredAt: ago(1), raw: { email: { from: { name: "Pat" } } } },
        { type: "SMS", direction: "INBOUND", body: "old", occurredAt: ago(40) },
        { type: "EMAIL_OUT", direction: "OUTBOUND", subject: "sent", occurredAt: ago(1) },
      ])
      .returning({ id: s.activities.id });
    [fresh, old, sent] = rows.map((r) => r.id);
  });
  afterAll(async () => t?.close());

  const flags = (u: TestUser) =>
    u.as(async (tx) => {
      const rows = await tx.select({ id: s.activities.id, unread: isUnread(u.id), starred: isStarred(u.id) }).from(s.activities).where(inArray(s.activities.id, [fresh, old, sent]));
      return Object.fromEntries(rows.map((r) => [r.id, r]));
    });

  it("unread = recent incoming not opened by you; old and sent count as read", async () => {
    const f = await flags(andrea);
    expect(f[fresh].unread).toBe(true);
    expect(f[old].unread).toBe(false);
    expect(f[sent].unread).toBe(false);
  });

  it("reading is personal and keeps the rest of raw", async () => {
    await andrea.as((tx) => setRead(tx, andrea.id, [fresh], true));
    expect((await flags(andrea))[fresh].unread).toBe(false);
    expect((await flags(ruvie))[fresh].unread).toBe(true);
    const [row] = await t.db.select({ raw: s.activities.raw }).from(s.activities).where(eq(s.activities.id, fresh));
    expect((row.raw as { email: { from: { name: string } } }).email.from.name).toBe("Pat");
    // Reading again doesn't change the first-read time.
    const first = (row.raw as { readBy: Record<string, string> }).readBy[andrea.id];
    await andrea.as((tx) => setRead(tx, andrea.id, [fresh], true));
    const [again] = await t.db.select({ raw: s.activities.raw }).from(s.activities).where(eq(s.activities.id, fresh));
    expect((again.raw as { readBy: Record<string, string> }).readBy[andrea.id]).toBe(first);
    // Mark unread again.
    await andrea.as((tx) => setRead(tx, andrea.id, [fresh], false));
    expect((await flags(andrea))[fresh].unread).toBe(true);
  });

  it("stars are personal and toggle", async () => {
    expect(await andrea.as((tx) => toggleStar(tx, andrea.id, old))).toBe(true);
    expect((await flags(andrea))[old].starred).toBe(true);
    expect((await flags(ruvie))[old].starred).toBe(false);
    expect(await andrea.as((tx) => toggleStar(tx, andrea.id, old))).toBe(false);
    expect((await flags(andrea))[old].starred).toBe(false);
  });

  it("show filters: unread / read / starred", async () => {
    await andrea.as((tx) => toggleStar(tx, andrea.id, sent));
    const ids = (show: "unread" | "read" | "starred") =>
      andrea.as(async (tx) => (await tx.select({ id: s.activities.id }).from(s.activities).where(and(inArray(s.activities.id, [fresh, old, sent]), showWhere(show, andrea.id)))).map((r) => r.id).sort());
    expect(await ids("unread")).toEqual([fresh]);
    expect(await ids("read")).toEqual([old, sent].sort());
    expect(await ids("starred")).toEqual([sent]);
  });

  it("rejects ids that aren't uuids", async () => {
    await expect(andrea.as((tx) => setRead(tx, "x' or 1=1", [fresh], true))).rejects.toThrow("Bad id");
  });
});
