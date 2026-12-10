import { describe, expect, it } from "vitest";
import { pageNumbers } from "@/components/pager";
import { groupsFor } from "@/components/nav-config";

describe("pageNumbers", () => {
  it("lists every page when there are few", () => {
    expect(pageNumbers(1, 3)).toEqual([1, 2, 3]);
  });
  it("keeps first, last and two either side, with gaps", () => {
    expect(pageNumbers(7, 14)).toEqual([1, null, 5, 6, 7, 8, 9, null, 14]);
  });
  it("fills a single-page gap instead of showing …", () => {
    expect(pageNumbers(4, 10)).toEqual([1, 2, 3, 4, 5, 6, null, 10]);
  });
});

describe("sidebar sections", () => {
  it("are Daily work, Workspaces and Tools", () => {
    expect(groupsFor(true, true).map((g) => g.label)).toEqual(["Daily work", "Workspaces", "Tools"]);
  });
  it("hide owner-only tools from staff but keep the rest", () => {
    const staff = groupsFor(false, true).flatMap((g) => g.items.map((i) => i.href));
    expect(staff).not.toContain("/invoices");
    expect(staff).toContain("/contacts");
    expect(groupsFor(true, true).flatMap((g) => g.items.map((i) => i.href))).toContain("/invoices");
  });
});

describe("team chat", () => {
  it("is not in the menu", () => {
    expect(groupsFor(true, true).flatMap((g) => g.items.map((i) => i.href))).not.toContain("/team-chat");
  });
});
