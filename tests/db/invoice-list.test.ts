/** Invoices page: owner only (RLS), paid / not paid / partly paid, overdue, search, no amounts. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as s from "@/db/schema";
import { daysLate, loadInvoices } from "@/lib/money/invoice-list";
import { createUser, hasTestDb, setupTestDb, type TestDb, type TestUser } from "../helpers/db";

describe("daysLate", () => {
  const now = new Date("2026-12-01T15:00:00Z");
  it("due date, else issued + terms; never negative", () => {
    expect(daysLate("2026-11-21", null, 30, now)).toBe(10);
    expect(daysLate(null, "2026-10-22", 30, now)).toBe(10);
    expect(daysLate("2026-12-20", null, 30, now)).toBe(0);
    expect(daysLate(null, null, 30, now)).toBe(0);
  });
});

describe.skipIf(!hasTestDb)("invoices list", () => {
  let t: TestDb;
  let owner: TestUser, va: TestUser;
  const now = new Date("2026-12-01T15:00:00Z");
  beforeAll(async () => {
    t = await setupTestDb();
    owner = await createUser(t, "OWNER");
    va = await createUser(t, "VA");
    const [org] = await t.db.insert(s.organizations).values({ name: "Acme Management" }).returning();
    const [job] = await t.db.insert(s.jobs).values({ serviceCode: "LL152", pipelineKey: "INSPECTION", stage: "INVOICED", clientOrgId: org.id }).returning();
    await t.db.insert(s.invoicesCache).values([
      { freshbooksInvoiceId: "1", invoiceNumber: "0101", jobId: job.id, status: "sent", amount: "500", paid: "0", outstanding: "500", issuedAt: "2026-10-01", dueAt: "2026-10-31" },
      { freshbooksInvoiceId: "2", invoiceNumber: "0102", jobId: job.id, status: "partial", amount: "800", paid: "300", outstanding: "500", issuedAt: "2026-11-25", dueAt: "2026-12-25" },
      { freshbooksInvoiceId: "3", invoiceNumber: "0103", status: "paid", amount: "200", paid: "200", outstanding: "0", issuedAt: "2026-11-01" },
      { freshbooksInvoiceId: "4", invoiceNumber: "0104", status: "draft", amount: "900", paid: "0", outstanding: "900" },
    ]);
  });
  afterAll(async () => t?.close());

  it("unpaid (default), overdue, drafts, paid; payment state; counts", async () => {
    const unpaid = await owner.as((tx) => loadInvoices(tx, { view: "unpaid", now }));
    expect(unpaid.rows.map((r) => [r.invoiceNumber, r.payment, r.daysLate, r.client])).toEqual([
      ["0102", "partial", 0, "Acme Management"],
      ["0101", "unpaid", 31, "Acme Management"],
    ]);
    expect(unpaid.totals).toEqual({ unpaidCount: 2, overdueCount: 1, drafts: 1, paid30: 1 });
    expect((await owner.as((tx) => loadInvoices(tx, { view: "overdue", now }))).rows.map((r) => r.invoiceNumber)).toEqual(["0101"]);
    expect((await owner.as((tx) => loadInvoices(tx, { view: "draft", now }))).rows.map((r) => [r.invoiceNumber, r.payment])).toEqual([["0104", null]]);
    expect((await owner.as((tx) => loadInvoices(tx, { view: "paid", now }))).rows.map((r) => [r.invoiceNumber, r.payment])).toEqual([["0103", "paid"]]);
    expect((await owner.as((tx) => loadInvoices(tx, { view: "all", q: "acme", now }))).rows).toHaveLength(2);
  });

  it("rows carry no dollar amounts", async () => {
    const { rows } = await owner.as((tx) => loadInvoices(tx, { view: "all", now }));
    for (const r of rows) expect(Object.keys(r).some((k) => /amount|paid$|outstanding|total/i.test(k))).toBe(false);
  });

  it("VAs see nothing (invoices are owner-only in the database)", async () => {
    const asVa = await va.as((tx) => loadInvoices(tx, { view: "all", now }));
    expect(asVa.rows).toEqual([]);
    expect(asVa.totals).toEqual({ unpaidCount: 0, overdueCount: 0, drafts: 0, paid30: 0 });
  });
});
