/** Boards: templates, cells by column type, groups/columns/items, and owner-only boards hidden from VAs. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import * as s from "@/db/schema";
import { addColumn, addGroup, addItem, addStatusLabel, createBoard, listBoards, loadBoard, parseValue, setCell } from "@/lib/boards";
import { createUser, hasTestDb, setupTestDb, type TestDb, type TestUser } from "../helpers/db";

describe("parseValue", () => {
  const labels = [{ id: "L1", label: "Done", color: "#00c875" }];
  it("checks each column type", () => {
    expect(parseValue("TEXT", "hello")).toBe("hello");
    expect(parseValue("NUMBER", "12.5")).toBe(12.5);
    expect(parseValue("DATE", "2026-12-31")).toBe("2026-12-31");
    expect(() => parseValue("DATE", "12/31/2026")).toThrow();
    expect(parseValue("CHECKBOX", true)).toBe(true);
    expect(parseValue("LINK", "drive.google.com/x")).toBe("https://drive.google.com/x");
    expect(parseValue("STATUS", "L1", labels)).toBe("L1");
    expect(() => parseValue("STATUS", "nope", labels)).toThrow(/isn't on this column/);
    expect(parseValue("TEXT", "")).toBeNull();
  });
});

describe.skipIf(!hasTestDb)("boards", () => {
  let t: TestDb;
  let va: TestUser, owner: TestUser, sub: TestUser;
  beforeAll(async () => {
    t = await setupTestDb();
    va = await createUser(t, "VA");
    owner = await createUser(t, "OWNER");
    sub = await createUser(t, "SUB");
  });
  afterAll(async () => t?.close());

  it("creates a board from a template with its groups and typed columns", async () => {
    const b = await va.as((tx) => createBoard(tx, { name: "Lead Inspection Reports", templateKey: "inspections", ownerOnly: false }));
    const loaded = await va.as((tx) => loadBoard(tx, b.id));
    expect(loaded!.groups.map((g) => g.name)).toEqual(["Scheduled", "In progress", "Sent"]);
    expect(loaded!.columns.map((c) => [c.name, c.type])).toEqual([["Address", "TEXT"], ["Inspector", "PERSON"], ["Status", "STATUS"], ["Report due", "DATE"], ["Files", "LINK"]]);
    expect(loaded!.columns[2].settings.labels!.map((l) => l.label)).toEqual(["Scheduled", "Field done", "Waiting on lab", "Drafting", "Sent"]);
  });

  it("items, cells, labels, new groups and columns; deleting a column removes its cells", async () => {
    const b = await va.as((tx) => createBoard(tx, { name: "Team to-do", templateKey: "todo", ownerOnly: false }));
    const l = await va.as((tx) => loadBoard(tx, b.id));
    const [todo] = l!.groups;
    const [ownerCol, statusCol, , dueCol] = l!.columns;
    const item = await va.as((tx) => addItem(tx, todo.id, "Send W9 to Renaissance"));
    await va.as((tx) => setCell(tx, item.id, ownerCol.id, va.id, va.id));
    await va.as((tx) => setCell(tx, item.id, statusCol.id, statusCol.settings.labels![1].id, va.id));
    await va.as((tx) => setCell(tx, item.id, dueCol.id, "2026-12-05", va.id));
    await expect(va.as((tx) => setCell(tx, item.id, dueCol.id, "next week", va.id))).rejects.toThrow();
    const labels = await va.as((tx) => addStatusLabel(tx, statusCol.id, "Waiting on client", "#a25ddc"));
    expect(labels.at(-1)!.label).toBe("Waiting on client");
    const g = await va.as((tx) => addGroup(tx, b.id, "Later"));
    const c = await va.as((tx) => addColumn(tx, b.id, "Hours", "NUMBER"));
    await va.as((tx) => setCell(tx, item.id, c.id, "2", va.id));
    let after = await va.as((tx) => loadBoard(tx, b.id));
    expect(after!.cells[item.id]).toMatchObject({ [ownerCol.id]: va.id, [dueCol.id]: "2026-12-05", [c.id]: 2 });
    expect(after!.groups.at(-1)!.id).toBe(g.id);
    await va.as((tx) => setCell(tx, item.id, dueCol.id, "", va.id)); // clearing removes the cell
    await va.as((tx) => tx.delete(s.boardColumns).where(eq(s.boardColumns.id, c.id)));
    after = await va.as((tx) => loadBoard(tx, b.id));
    expect(Object.keys(after!.cells[item.id]).sort()).toEqual([ownerCol.id, statusCol.id].sort());
  });

  it("owner-only boards (and everything in them) are invisible to VAs; non-staff see no boards", async () => {
    const priv = await owner.as((tx) => createBoard(tx, { name: "Pricing", templateKey: "blank", ownerOnly: true }));
    const l = await owner.as((tx) => loadBoard(tx, priv.id));
    const item = await owner.as((tx) => addItem(tx, l!.groups[0].id, "Mold quote $1,800"));
    expect((await va.as((tx) => listBoards(tx))).map((b) => b.name)).not.toContain("Pricing");
    expect(await va.as((tx) => loadBoard(tx, priv.id))).toBeNull();
    expect(await va.as((tx) => tx.select().from(s.boardItems).where(eq(s.boardItems.id, item.id)))).toEqual([]);
    await expect(va.as((tx) => addItem(tx, l!.groups[0].id, "sneaky"))).rejects.toThrow();
    await expect(va.as((tx) => createBoard(tx, { name: "x", templateKey: "blank", ownerOnly: true }))).rejects.toThrow();
    expect(await sub.as((tx) => listBoards(tx))).toEqual([]);
    expect((await owner.as((tx) => listBoards(tx))).map((b) => b.name)).toContain("Pricing");
  });
});

describe.skipIf(!hasTestDb)("board progress in the list", () => {
  let t: TestDb;
  let va: TestUser;
  beforeAll(async () => {
    t = await setupTestDb();
    va = await createUser(t, "VA");
  });
  afterAll(async () => t?.close());

  it("counts the first Status column's labels, empties in grey, archived items left out", async () => {
    const b = await va.as((tx) => createBoard(tx, { name: "Progress", templateKey: "todo", ownerOnly: false }));
    const l = await va.as((tx) => loadBoard(tx, b.id));
    const status = l!.columns.find((c) => c.name === "Status")!;
    const priority = l!.columns.find((c) => c.name === "Priority")!;
    const [notStarted, working] = status.settings.labels!;
    const a = await va.as((tx) => addItem(tx, l!.groups[0].id, "a"));
    const b2 = await va.as((tx) => addItem(tx, l!.groups[0].id, "b"));
    await va.as((tx) => addItem(tx, l!.groups[0].id, "c")); // empty
    const gone = await va.as((tx) => addItem(tx, l!.groups[0].id, "gone"));
    await va.as((tx) => setCell(tx, a.id, status.id, working.id, va.id));
    await va.as((tx) => setCell(tx, b2.id, status.id, notStarted.id, va.id));
    await va.as((tx) => setCell(tx, a.id, priority.id, priority.settings.labels![2].id, va.id)); // second status column: ignored
    await va.as((tx) => setCell(tx, gone.id, status.id, working.id, va.id));
    await t.db.update(s.boardItems).set({ archivedAt: new Date() }).where(eq(s.boardItems.id, gone.id));
    const [row] = (await va.as((tx) => listBoards(tx))).filter((x) => x.id === b.id);
    expect(row.progress.map((p) => [p.label, p.n])).toEqual([["Not started", 1], ["Working on it", 1], ["Empty", 1]]);
  });
});
