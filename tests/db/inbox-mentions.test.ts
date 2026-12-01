/** Messages: @tagging teammates in a note → "@ Mentions" filter until they open the message. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import * as s from "@/db/schema";
import { findMentions, addMessageNote, tagName } from "@/lib/inbox/side";
import { amongIds, loadTagged, markMentionsSeen, showWhere } from "@/lib/inbox/flags";
import { createUser, hasTestDb, setupTestDb, type TestDb, type TestUser } from "../helpers/db";

describe("findMentions / tagName", () => {
  const team = [
    { id: "a", name: "Andrea Cartilla" },
    { id: "j", name: "Jordan Adhami" },
    { id: "r1", name: "Ruvie Santos" },
    { id: "r2", name: "Ruvie Cruz" },
  ];
  it("first name when unique, full name otherwise", () => {
    expect(tagName(team[1], team)).toBe("Jordan");
    expect(tagName(team[2], team)).toBe("Ruvie Santos");
  });
  it("finds @First and @Full Name, case-insensitive, not inside emails", () => {
    expect(findMentions("@jordan can you call them? cc @Ruvie Cruz", team).sort()).toEqual(["j", "r2"]);
    expect(findMentions("email andrea@Jordan.com", team)).toEqual([]);
    expect(findMentions("@Jordanx", team)).toEqual([]);
  });
});

describe.skipIf(!hasTestDb)("@mentions in message notes", () => {
  let t: TestDb;
  let andrea: TestUser, jordan: TestUser;
  let msg: string, other: string;

  beforeAll(async () => {
    t = await setupTestDb();
    andrea = await createUser(t, "VA");
    jordan = await createUser(t, "OWNER");
    await t.db.update(s.profiles).set({ fullName: "Andrea Cartilla" }).where(eq(s.profiles.userId, andrea.id));
    await t.db.update(s.profiles).set({ fullName: "Jordan Adhami" }).where(eq(s.profiles.userId, jordan.id));
    const rows = await t.db.insert(s.activities).values([{ type: "EMAIL_IN", direction: "INBOUND", subject: "Bid due Friday" }, { type: "EMAIL_IN", direction: "INBOUND", subject: "Other" }]).returning({ id: s.activities.id });
    [msg, other] = rows.map((r) => r.id);
  });
  afterAll(async () => t?.close());

  const tagged = (u: TestUser, show: boolean) =>
    u.as(async (tx) => {
      const tg = await loadTagged(tx, u.id);
      return (await tx.select({ id: s.activities.id }).from(s.activities).where(and(inArray(s.activities.id, [msg, other]), show ? showWhere("mentions", u.id, tg) : amongIds(tg.unseen)))).map((r) => r.id);
    });

  it("tagging Jordan puts the message under his Mentions (not the author's)", async () => {
    const id = await andrea.as((tx) => addMessageNote(tx, msg, "@Jordan please approve the price. @Andrea reminder for me", andrea.id));
    const [n] = await t.db.select({ raw: s.activities.raw }).from(s.activities).where(eq(s.activities.id, id));
    expect((n.raw as { mentions: string[] }).mentions).toEqual([jordan.id]);
    expect(await tagged(jordan, false)).toEqual([msg]);
    expect(await tagged(andrea, false)).toEqual([]);
  });

  it("opening it clears the unseen tag but it stays under Mentions", async () => {
    await jordan.as((tx) => markMentionsSeen(tx, jordan.id, [msg]));
    expect(await tagged(jordan, false)).toEqual([]);
    expect(await tagged(jordan, true)).toEqual([msg]);
  });
});
