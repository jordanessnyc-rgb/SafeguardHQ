/** The CalDAV sign-in (tsdav account discovery) is reused between page views, but never a failed one. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const createDAVClient = vi.fn();
vi.mock("tsdav", () => ({ createDAVClient: (...a: unknown[]) => createDAVClient(...a) }));

const { TitanCalendar } = await import("@/lib/integrations/titan-calendar");
const cfg = { serverUrl: "https://dav.example.test/principals/", username: "crm@ess-nyc.com", password: "pw" };
const range = { start: new Date("2026-12-07T05:00:00Z"), end: new Date("2026-12-14T05:00:00Z") };
const cal = [{ url: "https://dav.example.test/cal/1/", name: "Work", color: null }];
const okClient = { fetchCalendarObjects: vi.fn(async () => []), fetchCalendars: vi.fn(async () => []) };

describe("Titan calendar client reuse", () => {
  beforeEach(() => createDAVClient.mockReset());

  it("signs in once for several page views", async () => {
    createDAVClient.mockResolvedValue(okClient);
    const f = vi.fn() as unknown as typeof fetch;
    await new TitanCalendar(cfg, f).fetchEvents(cal, range);
    await new TitanCalendar(cfg, f).fetchEvents(cal, range);
    expect(createDAVClient).toHaveBeenCalledTimes(1);
    expect(okClient.fetchCalendarObjects).toHaveBeenCalledTimes(2);
  });

  it("tries again after a failed sign-in, and never shares a client between different logins", async () => {
    const f = vi.fn() as unknown as typeof fetch;
    createDAVClient.mockRejectedValueOnce(new Error("401")).mockResolvedValue(okClient);
    await expect(new TitanCalendar(cfg, f).fetchEvents(cal, range)).rejects.toThrow("401");
    await new TitanCalendar(cfg, f).fetchEvents(cal, range);
    await new TitanCalendar({ ...cfg, password: "new" }, f).fetchEvents(cal, range);
    expect(createDAVClient).toHaveBeenCalledTimes(3);
  });
});
