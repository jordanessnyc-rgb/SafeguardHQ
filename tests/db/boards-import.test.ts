/** Board import (Monday bundle / Excel export) and subitems. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addItem, addSubitem, loadBoard, listBoards } from "@/lib/boards";
import { bundleFromMondayRows, bundleSchema, importBundle, type Bundle } from "@/lib/boards/import";
import { createUser, hasTestDb, setupTestDb, type TestDb, type TestUser } from "../helpers/db";

const bundle = (name: string, extra: Partial<Bundle["boards"][number]> = {}): Bundle =>
  bundleSchema.parse({
    format: "ess-boards",
    version: 1,
    boards: [
      {
        name,
        groups: [{ name: "To do", color: "#579bfc" }, { name: "Silverrock", color: "#00c875" }],
        columns: [
          { name: "Inspector", type: "STATUS", labels: [{ label: "Oli", color: "#579bfc" }] },
          { name: "Date", type: "DATE" },
          { name: "Owner", type: "PERSON" },
          { name: "Checked", type: "CHECKBOX" },
          { name: "Total", type: "NUMBER" },
        ],
        items: [
          { group: 0, name: "100-06 40th Road", values: { "0": "Oli", "1": "2025-06-14", "2": "Andrea" }, subitems: [{ name: "APT 2", values: { "0": "Azam", "3": true } }, { name: "APT 4", values: {} }] },
          { group: 1, name: "385 E 18th St", values: { "2": "Someone Else", "4": "1,350.00" } },
        ],
        ...extra,
      },
    ],
  });

describe("Monday Excel layout", () => {
  it("reads groups, items, subitems and guesses column types", () => {
    const rows = [
      ["Lead Inspection Reports"],
      [],
      ["To do"],
      ["Name", "Subitems", "Inspector", "Date", "Status"],
      ["100-06 40th Road", "APT 2, APT 4", "Oli", "2025-06-14", "Done"],
      ["Subitems", "Name", "Result", "Checked"],
      ["", "APT 2", "POSITIVE", "v"],
      ["", "APT 4", "NEGATIVE", ""],
      ["385 E 18th St", "", "Azam", "2025-06-17", "Stuck"],
      [],
      ["Silverrock"],
      ["Name", "Subitems", "Inspector", "Date", "Status"],
      ["12 Main St", "", "Oli", "", "Done"],
    ];
    const b = bundleFromMondayRows(rows, "file").boards[0];
    expect(b.name).toBe("Lead Inspection Reports");
    expect(b.groups.map((g) => g.name)).toEqual(["To do", "Silverrock"]);
    expect(b.columns.map((c) => [c.name, c.type])).toEqual([["Inspector", "TEXT"], ["Date", "DATE"], ["Status", "STATUS"], ["Result", "STATUS"], ["Checked", "CHECKBOX"]]);
    expect(b.items.map((i) => [i.group, i.name, i.subitems?.length ?? 0])).toEqual([[0, "100-06 40th Road", 2], [0, "385 E 18th St", 0], [1, "12 Main St", 0]]);
    expect(b.items[0].subitems![0].values).toEqual({ "3": "POSITIVE", "4": true });
  });
});

describe.skipIf(!hasTestDb)("board import", () => {
  let t: TestDb;
  let va: TestUser, owner: TestUser;
  beforeAll(async () => {
    t = await setupTestDb();
    va = await createUser(t, "VA");
    owner = await createUser(t, "OWNER");
  });
  afterAll(async () => t?.close());
  const members = () => [{ id: va.id, name: "Andrea Cartilla" }, { id: owner.id, name: "Jordan Adhami" }];

  it("imports groups, typed columns, items, subitems and cells; twice adds nothing", async () => {
    const res = await va.as((tx) => importBundle(tx, bundle("Lead Inspection Reports (test)"), { id: va.id, role: "VA" }, members()));
    expect(res[0]).toMatchObject({ status: "imported", items: 2, subitems: 2, textColumns: ["Owner"] }); // "Someone Else" isn't on the team
    const b = await va.as((tx) => loadBoard(tx, res[0].boardId!));
    expect(b!.groups.map((g) => [g.name, g.color])).toEqual([["To do", "#579bfc"], ["Silverrock", "#00c875"]]);
    const [insp, date, ownerCol, checked, total] = b!.columns;
    expect(ownerCol.type).toBe("TEXT");
    expect(insp.settings.labels!.map((l) => [l.label, l.color])).toEqual([["Oli", "#579bfc"], ["Azam", "#c4c4c4"]]);
    const top = b!.items.filter((i) => !i.parentItemId);
    const subs = b!.items.filter((i) => i.parentItemId);
    expect(top.map((i) => i.name)).toEqual(["100-06 40th Road", "385 E 18th St"]);
    expect(subs.map((i) => [i.name, i.parentItemId])).toEqual([["APT 2", top[0].id], ["APT 4", top[0].id]]);
    expect(b!.cells[top[0].id]).toMatchObject({ [insp.id]: insp.settings.labels![0].id, [date.id]: "2025-06-14", [ownerCol.id]: "Andrea" });
    expect(b!.cells[top[1].id]).toMatchObject({ [total.id]: 1350 });
    expect(b!.cells[subs[0].id]).toMatchObject({ [insp.id]: insp.settings.labels![1].id, [checked.id]: true });

    const again = await va.as((tx) => importBundle(tx, bundle("Lead Inspection Reports (test)"), { id: va.id, role: "VA" }, members()));
    expect(again[0].status).toBe("skipped");
  });

  it("matches Person names to the team", async () => {
    const res = await va.as((tx) => importBundle(tx, bundle("People board", { items: [{ group: 0, name: "Task", values: { "2": "Jordan" } }] }), { id: va.id, role: "VA" }, members()));
    const b = await va.as((tx) => loadBoard(tx, res[0].boardId!));
    expect(b!.columns[2].type).toBe("PERSON");
    expect(b!.cells[b!.items[0].id][b!.columns[2].id]).toBe(owner.id);
  });

  it("owner-only boards are imported by the owner only, and stay hidden from VAs", async () => {
    const asVa = await va.as((tx) => importBundle(tx, bundle("Invoice Tracker (test)", { ownerOnly: true }), { id: va.id, role: "VA" }, members()));
    expect(asVa[0]).toMatchObject({ status: "skipped" });
    const asOwner = await owner.as((tx) => importBundle(tx, bundle("Invoice Tracker (test)", { ownerOnly: true }), { id: owner.id, role: "OWNER" }, members()));
    expect(asOwner[0].status).toBe("imported");
    expect((await va.as((tx) => listBoards(tx))).map((b) => b.name)).not.toContain("Invoice Tracker (test)");
  });

  it("adds a subitem under an item, not under a subitem", async () => {
    const res = await va.as((tx) => importBundle(tx, bundle("Sub board"), { id: va.id, role: "VA" }, members()));
    const b = await va.as((tx) => loadBoard(tx, res[0].boardId!));
    const parent = b!.items.find((i) => !i.parentItemId)!;
    const child = await va.as((tx) => addSubitem(tx, parent.id, "APT 6"));
    expect(child).toMatchObject({ parentItemId: parent.id, groupId: parent.groupId, boardId: parent.boardId });
    await expect(va.as((tx) => addSubitem(tx, child.id, "nested"))).rejects.toThrow(/can't have their own/);
    const plain = await va.as((tx) => addItem(tx, parent.groupId, "Plain"));
    expect(plain.parentItemId).toBeNull();
  });
});
