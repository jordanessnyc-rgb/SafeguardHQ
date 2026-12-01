/** Messages: internal notes and tasks under an open message (no new tables). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import * as s from "@/db/schema";
import { addMessageNote, addMessageTask, loadMessageSide } from "@/lib/inbox/side";
import { createUser, hasTestDb, setupTestDb, type TestDb, type TestUser } from "../helpers/db";

describe.skipIf(!hasTestDb)("message notes and tasks", () => {
  let t: TestDb;
  let va: TestUser;
  let owner: TestUser;
  let withContact: { id: string; contactId: string | null; jobId: string | null };
  let stranger: { id: string; contactId: string | null; jobId: string | null };
  let sealed: string;

  beforeAll(async () => {
    t = await setupTestDb();
    va = await createUser(t, "VA");
    owner = await createUser(t, "OWNER");
    const [c] = await t.db.insert(s.contacts).values({ firstName: "Maria", lastName: "Lopez" }).returning();
    const rows = await t.db
      .insert(s.activities)
      .values([
        { type: "EMAIL_IN", direction: "INBOUND", contactId: c.id, subject: "Mold in 2R" },
        { type: "SMS", direction: "INBOUND", fromAddress: "+19175550111", body: "Who is this?" },
        { type: "EMAIL_IN", direction: "INBOUND", sensitive: true, subject: null },
      ])
      .returning({ id: s.activities.id, contactId: s.activities.contactId, jobId: s.activities.jobId });
    [withContact, stranger] = rows;
    sealed = rows[2].id;
    await t.db.insert(s.activities).values({ type: "NOTE", direction: "INTERNAL", contactId: c.id, body: "Prefers texts" });
  });
  afterAll(async () => t?.close());

  it("a note on a message stays internal, is linked to it and to the contact", async () => {
    const id = await va.as((tx) => addMessageNote(tx, withContact.id, "Called back, waiting on access"));
    const [n] = await t.db.select().from(s.activities).where(eq(s.activities.id, id));
    expect(n).toMatchObject({ type: "NOTE", direction: "INTERNAL", contactId: withContact.contactId, triageStatus: "SKIPPED" });
    expect((n.raw as { aboutActivityId: string }).aboutActivityId).toBe(withContact.id);
    const side = await va.as((tx) => loadMessageSide(tx, withContact));
    expect(side.notes.map((x) => [x.body, x.onThis])).toEqual([["Called back, waiting on access", true], ["Prefers texts", false]]);
  });

  it("notes are refused on AIRnyc / sealed messages", async () => {
    await expect(va.as((tx) => addMessageNote(tx, sealed, "x"))).rejects.toThrow("AIRnyc");
  });

  it("a task from a message from someone not in the CRM is found again through its link", async () => {
    await va.as((tx) => addMessageTask(tx, stranger.id, { title: "Find out who this is", assignee: owner.id, dueAt: new Date("2026-12-02T22:00:00Z") }));
    const side = await va.as((tx) => loadMessageSide(tx, stranger));
    expect(side.tasks.map((x) => [x.title, x.assignee])).toEqual([["Find out who this is", owner.id]]);
    const [task] = await t.db.select().from(s.tasks).where(eq(s.tasks.title, "Find out who this is"));
    expect(task.description).toContain(`id=${stranger.id}`);
    expect(task.description).toContain("a text message");
    // Not shown under an unrelated message.
    const other = await va.as((tx) => loadMessageSide(tx, withContact));
    expect(other.tasks.map((x) => x.title)).not.toContain("Find out who this is");
  });

  it("a task from a contact's message is on that contact; staff list is office staff", async () => {
    await va.as((tx) => addMessageTask(tx, withContact.id, { title: "Send proposal", assignee: va.id }));
    const [task] = await t.db.select().from(s.tasks).where(eq(s.tasks.title, "Send proposal"));
    expect(task.contactId).toBe(withContact.contactId);
    const side = await va.as((tx) => loadMessageSide(tx, withContact));
    expect(side.tasks.map((x) => x.title)).toContain("Send proposal");
    expect(side.staff.map((p) => p.id).sort()).toEqual([va.id, owner.id].sort());
  });
});
