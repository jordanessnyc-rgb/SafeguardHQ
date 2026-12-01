/** To file: file one message, or all still waiting from the same sender (never AIRnyc ones in bulk). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, inArray } from "drizzle-orm";
import * as s from "@/db/schema";
import { fileMessage } from "@/lib/inbox/file";
import { createUser, hasTestDb, setupTestDb, type TestDb, type TestUser } from "../helpers/db";

describe.skipIf(!hasTestDb)("filing from To file", () => {
  let t: TestDb;
  let va: TestUser;
  let ids: Record<string, string>;

  beforeAll(async () => {
    t = await setupTestDb();
    va = await createUser(t, "VA");
    const rows = await t.db
      .insert(s.activities)
      .values([
        { type: "EMAIL_IN", direction: "INBOUND", fromAddress: "notifications@vercel.com", subject: "v1", triageStatus: "NEEDS_REVIEW" },
        { type: "EMAIL_IN", direction: "INBOUND", fromAddress: "billing@vercel.com", subject: "v2", triageStatus: "NEEDS_REVIEW" },
        { type: "EMAIL_IN", direction: "INBOUND", fromAddress: "team@mail.vercel.com", subject: "v3", triageStatus: "BLOCKED" },
        { type: "EMAIL_IN", direction: "INBOUND", fromAddress: "x@vercel.com", subject: "v4", triageStatus: "REVIEWED", triageCategory: "EXISTING_JOB" },
        { type: "EMAIL_IN", direction: "INBOUND", fromAddress: "pat@gmail.com", subject: "p1", triageStatus: "NEEDS_REVIEW" },
        { type: "EMAIL_IN", direction: "INBOUND", fromAddress: "sam@gmail.com", subject: "s1", triageStatus: "NEEDS_REVIEW" },
      ])
      .returning({ id: s.activities.id, subject: s.activities.subject });
    ids = Object.fromEntries(rows.map((r) => [r.subject!, r.id]));
  });
  afterAll(async () => t?.close());

  const state = async (...subjects: string[]) =>
    Object.fromEntries(
      (await t.db.select({ subject: s.activities.subject, st: s.activities.triageStatus, cat: s.activities.triageCategory }).from(s.activities).where(inArray(s.activities.id, subjects.map((x) => ids[x])))).map((r) => [r.subject, `${r.st}/${r.cat ?? "-"}`]),
    );

  it("one message only, by default", async () => {
    expect(await va.as((tx) => fileMessage(tx, ids.p1, { category: "SPAM" }))).toBe(1);
    expect(await state("p1", "s1")).toEqual({ p1: "REVIEWED/SPAM", s1: "NEEDS_REVIEW/-" });
  });

  it("same sender: the rest from that company, not AIRnyc-blocked ones, not already filed ones", async () => {
    expect(await va.as((tx) => fileMessage(tx, ids.v1, { category: "VENDOR", sameSender: true }))).toBe(2);
    expect(await state("v1", "v2", "v3", "v4")).toEqual({ v1: "REVIEWED/VENDOR", v2: "REVIEWED/VENDOR", v3: "BLOCKED/-", v4: "REVIEWED/EXISTING_JOB" });
  });

  it("personal mail is never lumped together", async () => {
    const [x] = await t.db.insert(s.activities).values({ type: "EMAIL_IN", direction: "INBOUND", fromAddress: "pat@gmail.com", subject: "p2", triageStatus: "NEEDS_REVIEW" }).returning({ id: s.activities.id });
    ids.p2 = x.id;
    expect(await va.as((tx) => fileMessage(tx, ids.p2, { category: "OTHER", sameSender: true }))).toBe(1);
    expect(await state("s1")).toEqual({ s1: "NEEDS_REVIEW/-" });
    const [p2] = await t.db.select({ st: s.activities.triageStatus }).from(s.activities).where(eq(s.activities.id, ids.p2));
    expect(p2.st).toBe("REVIEWED");
  });
});
