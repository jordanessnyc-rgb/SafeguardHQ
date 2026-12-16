/** The Quo contacts check (lib/quo/contacts-check.ts) and the contacts list call. */
import { describe, expect, it } from "vitest";
import { QuoClient, type QuoContact } from "@/lib/integrations/quo";
import { checkContacts, reportCsv, type CrmPerson } from "@/lib/quo/contacts-check";

const q = (id: string, first: string | null, last: string | null, phones: string[], extra: { company?: string; emails?: string[] } = {}): QuoContact => ({
  id,
  defaultFields: { firstName: first, lastName: last, company: extra.company ?? null, phoneNumbers: phones.map((value) => ({ name: "mobile", value })), emails: (extra.emails ?? []).map((value) => ({ name: "work", value })) },
});
const person = (id: string, firstName: string, lastName: string, phones: string[]): CrmPerson => ({ id, firstName, lastName, phones, emails: [] });

describe("Quo contacts check", () => {
  const quo = [
    q("1", "Sam", "Sample", ["(718) 555-0100"]),
    q("2", "Samuel", "Sample", ["+17185550100"]), // same number as 1, typed differently
    q("3", "Dana", "Demo", ["3475550111"], { emails: ["Dana@Example.test"] }),
    q("4", "Dana", "Demo", ["9175550122"], { emails: ["dana@example.test"] }), // same email as 3
    q("5", null, null, ["2125550133"]),
    q("6", "No", "Number", []),
    q("7", "Short", "Number", ["555-01"]),
    q("8", "Wrong", "Name", ["6465550144"]),
    q("9", "Pat", "Lee", ["5165550155"]),
    q("10", "Pat", "Lee", ["5165550166"]), // same name, different number
  ];
  const crm = [person("a", "Sam", "Sample", ["+17185550100"]), person("b", "Right", "Person", ["+16465550144"]), person("c", "Only", "InCrm", ["+19295550177"]), person("d", "No", "Phone", [])];
  const r = checkContacts(quo, crm);

  it("finds the same number on two contacts however it was typed", () => {
    expect(r.total).toBe(10);
    expect(r.samePhone).toMatchObject([{ phone: "+17185550100", contacts: [{ id: "1" }, { id: "2" }] }]);
  });
  it("finds the same email and the same name, without repeating a set already listed", () => {
    expect(r.sameEmail.map((g) => [g.email, g.contacts.map((c) => c.id)])).toEqual([["dana@example.test", ["3", "4"]]]);
    // Dana Demo ×2 is already under "same email"; Pat Lee ×2 is new.
    expect(r.sameName.map((g) => g.contacts.map((c) => c.id))).toEqual([["9", "10"]]);
  });
  it("lists contacts with no name, no number, or an incomplete number", () => {
    expect(r.noName.map((c) => c.id)).toEqual(["5"]);
    expect(r.noPhone.map((c) => c.id)).toEqual(["6"]);
    expect(r.badPhone).toMatchObject([{ contact: { id: "7" }, value: "555-01" }]);
  });
  it("compares with the CRM by phone number", () => {
    expect(r.nameDiffers).toMatchObject([{ contact: { id: "8" }, crmId: "b", crmName: "Right Person" }]);
    // "Samuel Sample" vs CRM "Sam Sample" is a real difference; "Sam Sample" matches.
    expect(r.nameDiffers.some((n) => n.contact.id === "1")).toBe(false);
    expect(r.notInCrm.map((c) => c.id)).toEqual(["3", "4", "5", "9", "10"]);
    // In the CRM with a number Quo doesn't have. Someone with no number at all isn't listed.
    expect(r.crmNotInQuo.map((p) => p.id)).toEqual(["c"]);
  });
  it("exports one CSV row per finding", () => {
    const csv = reportCsv(r).split("\n");
    expect(csv[0]).toBe("Finding,Group,Name,Company,Phones,Emails,Note");
    expect(csv).toContain("Same phone number,(718) 555-0100,Sam Sample,,(718) 555-0100,,");
    expect(csv.some((l) => l.startsWith("Name differs from the CRM,(646) 555-0144,Wrong Name") && l.endsWith("CRM has: Right Person"))).toBe(true);
  });
});

describe("QuoClient.listContacts", () => {
  it("reads every page with GET only and stops at the last one", async () => {
    const calls: { url: string; method: string }[] = [];
    const pages = [
      { data: [q("1", "A", "A", [])], nextPageToken: "t2" },
      { data: [q("2", "B", "B", [])], nextPageToken: null },
    ];
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), method: init?.method ?? "GET" });
      return new Response(JSON.stringify(pages[calls.length - 1]), { status: 200 });
    }) as unknown as typeof fetch;
    const res = await new QuoClient("key", fetchImpl).listContacts();
    expect(res.contacts.map((c) => c.id)).toEqual(["1", "2"]);
    expect(res.truncated).toBe(false);
    expect(calls.map((c) => c.method)).toEqual(["GET", "GET"]);
    expect(calls[0].url).toMatch(/\/v1\/contacts\?maxResults=50$/);
    expect(calls[1].url).toMatch(/\/v1\/contacts\?maxResults=50&pageToken=t2$/);
  });
  it("gives up at the page limit and says so", async () => {
    const fetchImpl = (async () => new Response(JSON.stringify({ data: [q("x", "A", "A", [])], nextPageToken: "more" }), { status: 200 })) as unknown as typeof fetch;
    const res = await new QuoClient("key", fetchImpl).listContacts(3);
    expect(res.contacts).toHaveLength(3);
    expect(res.truncated).toBe(true);
  });
});
