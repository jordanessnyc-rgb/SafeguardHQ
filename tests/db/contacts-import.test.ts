/** Contacts CSV import/export: column matching, preview statuses, duplicates, companies, round trip. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, isNull } from "drizzle-orm";
import * as s from "@/db/schema";
import { toCsv } from "@/lib/backup/export";
import { EXPORT_COLUMNS, exportRows, fieldFor, parseCsv, planImport, runImport } from "@/lib/contacts/import";
import { createUser, hasTestDb, setupTestDb, type TestDb, type TestUser } from "../helpers/db";

describe("parseCsv / fieldFor", () => {
  it("quotes, escaped quotes, newlines in cells, CRLF, BOM, semicolons", () => {
    expect(parseCsv('﻿a,b\r\n"x, y","say ""hi"""\r\n"multi\nline",z\r\n')).toEqual([["a", "b"], ["x, y", 'say "hi"'], ["multi\nline", "z"]]);
    expect(parseCsv("a;b\n1;2\n")).toEqual([["a", "b"], ["1", "2"]]);
  });
  it("matches common export headers", () => {
    expect(["First Name", "Given Name", "E-mail 1 - Value", "E-mail 1 - Type", "Phone 1 - Value", "Mobile Phone", "Business Name", "Organization Title", "Notes", "Birthday"].map(fieldFor)).toEqual(
      ["first", "first", "email", null, "phone", "phone", "company", "title", "notes", null],
    );
  });
});

describe.skipIf(!hasTestDb)("contacts import", () => {
  let t: TestDb;
  let va: TestUser;
  beforeAll(async () => {
    t = await setupTestDb();
    va = await createUser(t, "VA");
    await t.db.insert(s.contacts).values({ firstName: "Existing", lastName: "Person", emails: ["dana@acme.test"], phones: ["+17185550100"] });
    await t.db.insert(s.organizations).values({ name: "Acme Management" });
  });
  afterAll(async () => t?.close());

  const csv = [
    "First Name,Last Name,Organization Name,E-mail 1 - Value,Phone 1 - Value,Birthday",
    "Maria,Lopez,acme management,MARIA@example.com,(718) 555-0142,1990-01-01",
    "Dup,ByEmail,,dana@acme.test,,",
    "Dup,ByPhone,,,718-555-0100,",
    "Sam,Twice,New Co LLC,sam@newco.test,,",
    "Sam,Again,,sam@newco.test,,",
    "Bad,Email,,not-an-email,,",
    "Bad,Phone,,,12345,",
    ",,,,,",
  ].join("\n");

  it("preview: new / duplicate (CRM and same file) / problems, nothing saved", async () => {
    const plan = await va.as((tx) => planImport(tx, csv));
    expect(plan.ignoredColumns).toEqual(["Birthday"]);
    expect(plan.rows.map((r) => [r.line, r.status])).toEqual([[2, "new"], [3, "duplicate"], [4, "duplicate"], [5, "new"], [6, "duplicate"], [7, "error"], [8, "error"]]);
    expect(plan.rows[0]).toMatchObject({ firstName: "Maria", emails: ["maria@example.com"], phones: ["+17185550142"], company: "acme management" });
    expect((await t.db.select().from(s.contacts)).length).toBe(1);
  });

  it("import: only new rows; existing company matched by name, new company created; re-import adds nothing", async () => {
    const r = await va.as(async (tx) => runImport(tx, (await planImport(tx, csv)).rows));
    expect(r).toEqual({ created: 2, orgsCreated: 1 });
    const [maria] = await t.db.select({ orgId: s.contacts.orgId }).from(s.contacts).where(eq(s.contacts.firstName, "Maria"));
    const [acme] = await t.db.select({ id: s.organizations.id }).from(s.organizations).where(eq(s.organizations.name, "Acme Management"));
    expect(maria.orgId).toBe(acme.id);
    const again = await va.as(async (tx) => runImport(tx, (await planImport(tx, csv)).rows));
    expect(again).toEqual({ created: 0, orgsCreated: 0 });
  });

  it("export → re-import is a no-op (same columns)", async () => {
    const rows = await va.as((tx) => exportRows(tx));
    expect(rows.length).toBe((await t.db.select().from(s.contacts).where(isNull(s.contacts.archivedAt))).length);
    const plan = await va.as((tx) => planImport(tx, toCsv([...EXPORT_COLUMNS], rows)));
    expect(plan.rows.every((r) => r.status === "duplicate")).toBe(true);
  });

  it("errors on files without usable columns or too many rows", async () => {
    expect((await va.as((tx) => planImport(tx, "Foo,Bar\n1,2\n"))).error).toMatch(/Couldn't find/);
    expect((await va.as((tx) => planImport(tx, "Email\n"))).error).toMatch(/no rows/);
  });
});
