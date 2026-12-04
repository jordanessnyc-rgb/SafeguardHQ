import { describe, expect, it } from "vitest";
import { FEATURES, HIDDEN_PATHS, STOPPED_TASKS } from "@/lib/features";
import { groupsFor, NEW_ITEMS } from "@/components/nav-config";

describe("switched-off features", () => {
  const menu = groupsFor(true, true).flatMap((g) => g.items.map((i) => i.href));

  it("leave the menu and the + New list, for the owner too", () => {
    for (const path of HIDDEN_PATHS) expect(menu).not.toContain(path);
    expect(NEW_ITEMS.map((i) => i.href)).not.toContain("/bids/new");
  });

  it("keep everything that is still in use", () => {
    for (const path of ["/", "/jobs", "/properties", "/inbox", "/team-chat", "/schedule", "/boards", "/board", "/airnyc", "/contacts", "/organizations", "/invoices", "/reports", "/admin"])
      expect(menu).toContain(path);
    expect(NEW_ITEMS.map((i) => i.href)).toContain("/airnyc/new");
  });

  it("stop the bid and compliance-reminder background jobs", () => {
    expect(FEATURES.bids).toBe(false);
    expect(FEATURES.complianceReminders).toBe(false);
    expect(STOPPED_TASKS).toEqual(["bids-city-record", "bids-email", "compliance"]);
  });
});
