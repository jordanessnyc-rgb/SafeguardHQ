/**
 * Migration 0038: every row-level-security policy evaluates its helper calls once per query
 * ("(select is_staff())"), not once per row. Same rules, just faster.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as s from "@/db/schema";
import { createUser, hasTestDb, setupTestDb, type TestDb } from "../helpers/db";

describe.skipIf(!hasTestDb)("RLS helpers run once per query", () => {
  let t: TestDb;
  beforeAll(async () => {
    t = await setupTestDb();
  });
  afterAll(async () => t?.close());

  it("no policy calls is_staff / is_owner / current_app_role / auth.uid outside a (select …)", async () => {
    const { rows } = await t.pool.query<{ policyname: string; tablename: string; expr: string }>(
      `select policyname, tablename, coalesce(qual, '') || ' ' || coalesce(with_check, '') as expr from pg_policies where schemaname = 'public'`,
    );
    expect(rows.length).toBeGreaterThan(50);
    const call = /(auth\.uid|is_staff|is_owner|current_app_role)\(\)/g;
    const wrapped = /SELECT (auth\.uid|is_staff|is_owner|current_app_role)\(\)/g;
    const bare = rows.filter((r) => (r.expr.match(call)?.length ?? 0) !== (r.expr.match(wrapped)?.length ?? 0));
    expect(bare.map((r) => `${r.tablename}.${r.policyname}: ${r.expr}`)).toEqual([]);
  });

  it("the rules themselves still hold", async () => {
    const va = await createUser(t, "VA");
    const owner = await createUser(t, "OWNER");
    const sub = await createUser(t, "SUB");
    await t.db.insert(s.contacts).values({ firstName: "Visible" });
    await t.db.insert(s.invoicesCache).values({ freshbooksInvoiceId: "rls-1", status: "sent" });
    expect((await va.as((tx) => tx.select().from(s.contacts))).length).toBe(1);
    expect((await sub.as((tx) => tx.select().from(s.contacts))).length).toBe(0); // not office staff
    expect((await va.as((tx) => tx.select().from(s.invoicesCache))).length).toBe(0); // owner-only money table
    expect((await owner.as((tx) => tx.select().from(s.invoicesCache))).length).toBe(1);
  });
});
