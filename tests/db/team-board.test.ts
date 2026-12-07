/** Team board: which tasks show, Mine, and grouping by status / person / due date. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import * as s from "@/db/schema";
import { columnsBoard, dueGroup, groupBoard, loadBoard, personBoard } from "@/lib/tasks/board";
import { createUser, hasTestDb, setupTestDb, type TestDb, type TestUser } from "../helpers/db";

describe("dueGroup", () => {
  const now = new Date("2026-12-01T15:00:00Z"); // 10 AM New York
  it("New York days", () => {
    expect(dueGroup(new Date("2026-11-30T22:00:00Z"), now)).toBe("overdue");
    expect(dueGroup(new Date("2026-12-01T22:00:00Z"), now)).toBe("today");
    expect(dueGroup(new Date("2026-12-02T04:30:00Z"), now)).toBe("today"); // 11:30 PM Dec 1 in NY
    expect(dueGroup(new Date("2026-12-06T15:00:00Z"), now)).toBe("week");
    expect(dueGroup(new Date("2026-12-20T15:00:00Z"), now)).toBe("later");
    expect(dueGroup(null, now)).toBe("none");
  });
});

describe.skipIf(!hasTestDb)("team board", () => {
  let t: TestDb;
  let andrea: TestUser, jordan: TestUser;
  const now = new Date();
  beforeAll(async () => {
    t = await setupTestDb();
    andrea = await createUser(t, "VA");
    jordan = await createUser(t, "OWNER");
    await t.db.update(s.profiles).set({ fullName: "Andrea" }).where(eq(s.profiles.userId, andrea.id));
    await t.db.update(s.profiles).set({ fullName: "Jordan" }).where(eq(s.profiles.userId, jordan.id));
    const day = 86_400_000;
    await t.db.insert(s.tasks).values([
      { title: "Call Acme back", assignee: andrea.id, status: "OPEN", dueAt: new Date(now.getTime() - day) },
      { title: "Draft mold report", assignee: jordan.id, status: "IN_PROGRESS", dueAt: new Date(now.getTime() + 2 * day) },
      { title: "Order lab supplies", status: "OPEN" },
      { title: "Sent W9", assignee: andrea.id, status: "DONE", completedAt: new Date(now.getTime() - 2 * day) },
      { title: "Old done", assignee: andrea.id, status: "DONE", completedAt: new Date(now.getTime() - 40 * day) },
      { title: "Archived", assignee: andrea.id, status: "OPEN", archivedAt: now },
    ]);
  });
  afterAll(async () => t?.close());

  it("shows open items and things finished in the last 14 days; Mine = assigned to me", async () => {
    const all = await andrea.as((tx) => loadBoard(tx, {}));
    expect(all.items.map((i) => i.title).sort()).toEqual(["Call Acme back", "Draft mold report", "Order lab supplies", "Sent W9"]);
    expect(all.staff.map((p) => p.name)).toEqual(["Andrea", "Jordan"]);
    const mine = await andrea.as((tx) => loadBoard(tx, { mine: andrea.id }));
    expect(mine.items.map((i) => i.title).sort()).toEqual(["Call Acme back", "Sent W9"]);
  });

  it("groups by status, person and due date; finished items last", async () => {
    const { items, staff } = await andrea.as((tx) => loadBoard(tx, {}));
    const titles = (by: "status" | "person" | "due") => groupBoard(items, by, staff, now).map((g) => [g.key, g.items.map((i) => i.title)]);
    expect(titles("status")).toEqual([["todo", ["Call Acme back", "Order lab supplies"]], ["working", ["Draft mold report"]], ["done", ["Sent W9"]]]);
    expect(titles("person")).toEqual([[andrea.id, ["Call Acme back"]], [jordan.id, ["Draft mold report"]], ["nobody", ["Order lab supplies"]], ["done", ["Sent W9"]]]);
    expect(titles("due")).toEqual([["overdue", ["Call Acme back"]], ["today", []], ["week", ["Draft mold report"]], ["later", []], ["none", ["Order lab supplies"]], ["done", ["Sent W9"]]]);
    // Adding from a person's group asks that person; the Done group has no "+ Add item".
    const byPerson = groupBoard(items, "person", staff, now);
    expect(byPerson.find((g) => g.key === jordan.id)?.add).toEqual({ assignee: jordan.id });
    expect(byPerson.find((g) => g.key === "done")?.add).toBeUndefined();
  });

  it("violation-outreach to-dos live in their own workspace, not on Team to-dos", async () => {
    const [o] = await t.db.insert(s.tasks).values({ title: "New violations at 1 MAIN ST: 2 HPD — draft outreach", source: "SYSTEM_RULE", status: "OPEN" }).returning();
    // A hand-typed to-do that merely mentions outreach stays on Team to-dos.
    const [m] = await t.db.insert(s.tasks).values({ title: "Plan outreach — draft outreach", source: "MANUAL", status: "OPEN" }).returning();
    const team = await andrea.as((tx) => loadBoard(tx, { kind: "team" }));
    const outreach = await andrea.as((tx) => loadBoard(tx, { kind: "outreach" }));
    expect(team.items.map((i) => i.id)).toContain(m.id);
    expect(team.items.map((i) => i.id)).not.toContain(o.id);
    expect(outreach.items.map((i) => i.id)).toEqual([o.id]);
    await t.db.delete(s.tasks).where(eq(s.tasks.id, o.id));
    await t.db.delete(s.tasks).where(eq(s.tasks.id, m.id));
  });

  it("By due date: one column per person, most urgent first; notes come through", async () => {
    const day = 86_400_000;
    const [later] = await t.db.insert(s.tasks).values({ title: "Andrea later", assignee: andrea.id, status: "OPEN", dueAt: new Date(now.getTime() + 9 * day), description: "bring ladder" }).returning();
    const { items, staff } = await andrea.as((tx) => loadBoard(tx, { kind: "team" }));
    const cols = columnsBoard(items, staff);
    expect(cols.map((c) => [c.key, c.items.map((i) => i.title)])).toEqual([
      [andrea.id, ["Call Acme back", "Andrea later"]],
      [jordan.id, ["Draft mold report"]],
      ["nobody", ["Order lab supplies"]],
    ]);
    expect(cols[0].add).toEqual({ assignee: andrea.id });
    expect(cols[0].items[1].notes).toBe("bring ladder");
    // No "Not assigned" column when everything has an owner.
    expect(columnsBoard(items.filter((i) => i.assignee), staff).map((c) => c.key)).toEqual([andrea.id, jordan.id]);
    await t.db.delete(s.tasks).where(eq(s.tasks.id, later.id));
  });

  it("deleting a to-do (staff, not only owners) removes it from the board", async () => {
    const [x] = await t.db.insert(s.tasks).values({ title: "Throwaway", assignee: andrea.id, status: "OPEN" }).returning();
    // Same write as the trash button (deleteBoardItem), as the VA under RLS.
    const rows = await andrea.as((tx) => tx.update(s.tasks).set({ archivedAt: new Date() }).where(eq(s.tasks.id, x.id)).returning({ id: s.tasks.id }));
    expect(rows).toHaveLength(1);
    const { items } = await andrea.as((tx) => loadBoard(tx, { kind: "team" }));
    expect(items.map((i) => i.id)).not.toContain(x.id);
    await t.db.delete(s.tasks).where(eq(s.tasks.id, x.id));
  });

  it("one person's list: main list, their own groups (no date buckets), then Done; deleting a group keeps its to-dos", async () => {
    // A VA can make a group on Jordan's list and file a to-do in it (RLS: staff).
    const [g] = await andrea.as((tx) => tx.insert(s.todoGroups).values({ ownerId: jordan.id, name: "Calls to make" }).returning());
    await andrea.as((tx) => tx.insert(s.todoGroups).values({ ownerId: andrea.id, name: "Andrea only" }));
    const [x] = await t.db.insert(s.tasks).values({ title: "Call the super", assignee: jordan.id, status: "OPEN", todoGroupId: g.id }).returning();
    const { items, todoGroups } = await andrea.as((tx) => loadBoard(tx, { kind: "team" }));
    const jordans = items.filter((i) => i.assignee === jordan.id);
    const board = personBoard(jordans, todoGroups, jordan.id);
    expect(board.map((b) => [b.key === g.id ? "calls" : b.key, b.title, b.items.map((i) => i.title)])).toEqual([
      ["main", "To-dos", ["Draft mold report"]],
      ["calls", "Calls to make", ["Call the super"]],
      ["done", "Done (last 14 days)", []],
    ]);
    expect(board[1].add).toEqual({ assignee: jordan.id, groupId: g.id });
    // Delete the group: the to-do stays and falls back to the main list.
    await andrea.as((tx) => tx.delete(s.todoGroups).where(eq(s.todoGroups.id, g.id)));
    const [after] = await t.db.select().from(s.tasks).where(eq(s.tasks.id, x.id));
    expect(after.todoGroupId).toBeNull();
    await t.db.delete(s.tasks).where(eq(s.tasks.id, x.id));
    await t.db.delete(s.todoGroups);
  });
});
