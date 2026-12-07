/** Drag-to-reorder in the board list: shared order, VAs only move what they can see, stale lists refused. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import * as s from "@/db/schema";
import { createBoard, listBoards, reorderBoards } from "@/lib/boards";
import { createUser, hasTestDb, setupTestDb, type TestDb, type TestUser } from "../helpers/db";

describe.skipIf(!hasTestDb)("reorder boards", () => {
  let t: TestDb;
  let va: TestUser, owner: TestUser;
  const b: Record<string, string> = {};
  beforeAll(async () => {
    t = await setupTestDb();
    va = await createUser(t, "VA");
    owner = await createUser(t, "OWNER");
    for (const [name, ownerOnly] of [["Leads", false], ["Invoices", true], ["Reports", false], ["Jordan's to-do", false]] as const) {
      b[name] = (await owner.as((tx) => createBoard(tx, { name, templateKey: "blank", ownerOnly }))).id;
    }
  });
  afterAll(async () => t?.close());
  const names = (u: TestUser) => u.as(async (tx) => (await listBoards(tx)).map((x) => x.name));

  it("moves a board to the top for everyone", async () => {
    expect(await names(owner)).toEqual(["Leads", "Invoices", "Reports", "Jordan's to-do"]);
    await owner.as((tx) => reorderBoards(tx, [b["Jordan's to-do"], b.Leads, b.Invoices, b.Reports]));
    expect(await names(owner)).toEqual(["Jordan's to-do", "Leads", "Invoices", "Reports"]);
    expect(await names(va)).toEqual(["Jordan's to-do", "Leads", "Reports"]);
  });

  it("a VA reorders only what they see; the owner-only board keeps its place", async () => {
    await va.as((tx) => reorderBoards(tx, [b.Reports, b["Jordan's to-do"], b.Leads]));
    expect(await names(va)).toEqual(["Reports", "Jordan's to-do", "Leads"]);
    // Invoices stays in the third slot it held.
    expect(await names(owner)).toEqual(["Reports", "Jordan's to-do", "Invoices", "Leads"]);
  });

  it("refuses a list that doesn't match (stale page, or a board the VA can't see)", async () => {
    await expect(va.as((tx) => reorderBoards(tx, [b.Leads, b.Reports]))).rejects.toThrow(/changed/);
    await expect(va.as((tx) => reorderBoards(tx, [b.Leads, b.Reports, b.Invoices]))).rejects.toThrow(/changed/);
  });

  it("works when older boards all share position 0", async () => {
    await t.db.update(s.boards).set({ position: 0 });
    await t.db.update(s.boards).set({ createdAt: new Date(Date.now() - 1000) }).where(eq(s.boards.id, b.Leads));
    await owner.as((tx) => reorderBoards(tx, [b.Invoices, b.Reports, b["Jordan's to-do"], b.Leads]));
    expect(await names(owner)).toEqual(["Invoices", "Reports", "Jordan's to-do", "Leads"]);
  });
});
