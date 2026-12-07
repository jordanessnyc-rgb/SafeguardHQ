/** Team board: which tasks show, Mine, and grouping by status / person / due date. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import * as s from "@/db/schema";
import { dueGroup, groupBoard, loadBoard } from "@/lib/tasks/board";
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

  it("violation-outreach to-dos sit in their own labelled folder at the top", async () => {
    const { items, staff } = await andrea.as((tx) => loadBoard(tx, {}));
    const base = items[0];
    const outreach = { ...base, id: "o1", title: "New violations at 1 MAIN ST: 2 HPD — draft outreach", source: "SYSTEM_RULE", status: "OPEN" as const, assignee: null };
    const done = { ...outreach, id: "o2", status: "DONE" as const };
    for (const by of ["status", "person", "due"] as const) {
      const groups = groupBoard([...items, outreach, done], by, staff, now);
      expect(groups[0]).toMatchObject({ key: "outreach", title: "Violation outreach" });
      expect(groups[0].items.map((i) => i.id)).toEqual(["o1"]);
      expect(groups[0].add).toBeUndefined();
      expect(groups.slice(1).flatMap((g) => g.items).some((i) => i.id === "o1")).toBe(false);
      expect(groups.at(-1)?.items.some((i) => i.id === "o2")).toBe(true);
    }
    // No outreach to-dos → no empty folder.
    expect(groupBoard(items, "status", staff, now)[0].key).toBe("todo");
  });
});
