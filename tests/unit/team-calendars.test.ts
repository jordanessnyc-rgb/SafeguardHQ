import { describe, expect, it } from "vitest";
import { titanCalendarAccountsFromEnv } from "@/lib/integrations/titan-calendar";
import { loadTeamExternal } from "@/lib/schedule/external";

const week = ["2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13"];

describe("titanCalendarAccountsFromEnv", () => {
  it("is empty when the calendar is off", () => {
    expect(titanCalendarAccountsFromEnv({ TITAN_USER: "jordan@ess-nyc.com", TITAN_PASSWORD: "x", TITAN_USER_2: "r@ess-nyc.com", TITAN_PASSWORD_2: "y" } as unknown as NodeJS.ProcessEnv)).toEqual([]);
  });

  it("adds each TITAN_USER_N mailbox after the main account, skipping gaps and duplicates", () => {
    const a = titanCalendarAccountsFromEnv({
      TITAN_CALDAV_ENABLED: "true",
      TITAN_USER: "jordan@ess-nyc.com",
      TITAN_PASSWORD: "x",
      TITAN_USER_2: "rsamson@ess-nyc.com",
      TITAN_PASSWORD_2: "y",
      TITAN_USER_3: "JORDAN@ess-nyc.com",
      TITAN_PASSWORD_3: "z",
      TITAN_USER_5: "sales@ess-nyc.com",
      TITAN_PASSWORD_5: "w",
      TITAN_USER_6: "nopassword@ess-nyc.com",
    } as unknown as NodeJS.ProcessEnv);
    expect(a.map((x) => [x.username, x.primary])).toEqual([
      ["jordan@ess-nyc.com", true],
      ["rsamson@ess-nyc.com", false],
      ["sales@ess-nyc.com", false],
    ]);
  });
});

describe("loadTeamExternal", () => {
  const cal = (url: string) => ({ url, name: "Calendar", color: null });
  const event = (id: string, calendarUrl: string) => ({
    id,
    uid: id,
    calendarUrl,
    title: id,
    location: null,
    description: null,
    start: new Date("2026-12-08T15:00:00Z"),
    end: new Date("2026-12-08T16:00:00Z"),
    allDay: false,
    recurring: false,
    recurrenceId: null,
    href: null,
    etag: null,
  });

  it("names each calendar after its owner and merges events", async () => {
    const r = await loadTeamExternal(
      [
        { username: "jordan@ess-nyc.com", titan: { listCalendars: async () => [cal("j")], fetchEvents: async () => [event("a", "j")] } as never },
        { username: "rsamson@ess-nyc.com", titan: { listCalendars: async () => [cal("r")], fetchEvents: async () => [event("b", "r")] } as never },
      ],
      week,
      [],
      new Map([["rsamson@ess-nyc.com", "Ruvie"]]),
    );
    expect(r.calendars.map((c) => c.name)).toEqual(["jordan · Calendar", "Ruvie · Calendar"]);
    expect(r.events.map((e) => e.title).sort()).toEqual(["a", "b"]);
    expect(r.error).toBeNull();
  });

  it("one account failing only hides its own events", async () => {
    const r = await loadTeamExternal(
      [
        { username: "jordan@ess-nyc.com", titan: { listCalendars: async () => [cal("j")], fetchEvents: async () => [event("a", "j")] } as never },
        { username: "rsamson@ess-nyc.com", titan: { listCalendars: async () => Promise.reject(new Error("CalDAV 401")), fetchEvents: async () => [] } as never },
      ],
      week,
      [],
    );
    expect(r.events.map((e) => e.title)).toEqual(["a"]);
    expect(r.error).toBe("rsamson: CalDAV 401");
  });

  it("keeps plain calendar names with a single account", async () => {
    const r = await loadTeamExternal([{ username: "jordan@ess-nyc.com", titan: { listCalendars: async () => [cal("j")], fetchEvents: async () => [] } as never }], week, []);
    expect(r.calendars.map((c) => c.name)).toEqual(["Calendar"]);
  });
});
