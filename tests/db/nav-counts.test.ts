/** The menu badges come from one statement (lib/nav-counts.ts); check each number and that RLS still applies. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as s from "@/db/schema";
import { navCounts } from "@/lib/nav-counts";
import { unreadByChannel } from "@/lib/team/conversations";
import { createUser, hasTestDb, setupTestDb, type TestDb, type TestUser } from "../helpers/db";

const ago = (min: number) => new Date(Date.now() - min * 60_000);

describe.skipIf(!hasTestDb)("nav counts (database)", () => {
  let t: TestDb;
  let va: TestUser;
  let va2: TestUser;
  let field: TestUser;

  beforeAll(async () => {
    t = await setupTestDb();
    await createUser(t, "OWNER");
    va = await createUser(t, "VA");
    va2 = await createUser(t, "VA");
    field = await createUser(t, "FIELD");
    await t.db.insert(s.tasks).values([
      { title: "Overdue, unassigned", dueAt: ago(3 * 24 * 60) },
      { title: "Overdue, mine", dueAt: ago(60), assignee: va.id },
      { title: "Someone else's", dueAt: ago(60), assignee: va2.id },
      { title: "Next week", dueAt: new Date(Date.now() + 7 * 86_400_000), assignee: va.id },
      { title: "No date", assignee: va.id },
      { title: "Done", dueAt: ago(60), assignee: va.id, status: "DONE" },
    ]);
    await t.db.insert(s.activities).values([
      { type: "EMAIL_IN", direction: "INBOUND", fromAddress: "a@x.test", subject: "One", body: "1", occurredAt: ago(30) },
      { type: "EMAIL_IN", direction: "INBOUND", fromAddress: "a@x.test", subject: "Two", body: "2", occurredAt: ago(20) },
      { type: "SMS", direction: "INBOUND", fromAddress: "+19295550101", body: "text", occurredAt: ago(10) },
      { type: "SMS", direction: "OUTBOUND", toAddress: "+19295550101", body: "reply", occurredAt: ago(5) },
    ]);
    await t.db.insert(s.teamMessages).values([
      { authorId: va2.id, body: "hello team" },
      { authorId: va.id, body: "my own message" },
    ]);
    await t.db.insert(s.notifications).values([
      { userId: va.id, kind: "ASSIGNED", title: "Assigned to you" },
      { userId: va.id, kind: "MENTION_CHAT", title: "Chat mention (counted as chat, not twice)" },
      { userId: va2.id, kind: "ASSIGNED", title: "Not mine" },
    ]);
  });
  afterAll(async () => t?.close());

  it("counts due tasks, unread messages on both sides, and chat + notifications", async () => {
    const c = await va.as((tx) => navCounts(tx, va.id));
    expect(c.tasks).toBe(2); // overdue unassigned + overdue mine
    expect(c.inbox).toBe(3); // 2 emails + 1 text; my outbound reply doesn't count
    expect(c.chat).toBe(2); // 1 chat message from someone else + 1 assignment notification
    const split = await va.as((tx) => unreadByChannel(tx, va.id));
    expect(split).toEqual({ email: 2, phone: 1 });
    expect(c.inbox).toBe(split.email + split.phone);
  });

  it("still runs under RLS: field staff, who can't see office data, get zeros", async () => {
    expect(await field.as((tx) => navCounts(tx, field.id))).toEqual({ tasks: 0, inbox: 0, chat: 0 });
  });
});
