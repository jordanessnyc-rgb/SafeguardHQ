/** Contact type (worked out from jobs / company, or set by hand) and the People filters behind it. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, inArray, sql } from "drizzle-orm";
import * as s from "@/db/schema";
import { hasOpenJobSql, kindSql, quietSql } from "@/lib/contacts/kind";
import { createUser, hasTestDb, setupTestDb, type TestDb, type TestUser } from "../helpers/db";

describe.skipIf(!hasTestDb)("contact type", () => {
  let t: TestDb;
  let va: TestUser;
  const ids: Record<string, string> = {};
  beforeAll(async () => {
    t = await setupTestDb();
    va = await createUser(t, "VA");
    const [lab] = await t.db.insert(s.organizations).values({ name: "EMSL", type: "LAB" }).returning();
    const [agency] = await t.db.insert(s.organizations).values({ name: "HPD", type: "GOV_AGENCY" }).returning();
    const mk = async (key: string, v: Partial<typeof s.contacts.$inferInsert> = {}) => {
      const [c] = await t.db.insert(s.contacts).values({ firstName: key, ...v }).returning();
      ids[key] = c.id;
    };
    await mk("client");
    await mk("past");
    await mk("lead");
    await mk("caller", { source: "QUO" });
    await mk("vendor", { orgId: lab.id });
    await mk("partner", { orgId: agency.id });
    await mk("other");
    await mk("handset", { relationship: "PARTNER" });
    const old = new Date(Date.now() - 500 * 864e5);
    await t.db.insert(s.jobs).values([
      { serviceCode: "LL152", pipelineKey: "INSPECTION", stage: "SCHEDULED", clientContactId: ids.client },
      { serviceCode: "LL152", pipelineKey: "INSPECTION", stage: "PAID", clientContactId: ids.past, createdAt: old },
      { serviceCode: "MOLD_ASSESS", pipelineKey: "INSPECTION", stage: "PROPOSAL_SENT", clientContactId: ids.lead },
      { serviceCode: "MOLD_ASSESS", pipelineKey: "INSPECTION", stage: "SIGNED", clientContactId: ids.handset },
    ]);
    // a trigger stamps stage_entered_at on insert; backdate it afterwards (stage unchanged, so it sticks)
    await t.db.update(s.jobs).set({ stageEnteredAt: old }).where(eq(s.jobs.clientContactId, ids.past));
    await t.db.insert(s.activities).values({ type: "NOTE", contactId: ids.client, body: "called", occurredAt: new Date() });
  });
  afterAll(async () => t?.close());

  const kinds = () =>
    va.as(async (tx) => Object.fromEntries((await tx.select({ name: s.contacts.firstName, kind: kindSql() }).from(s.contacts).where(inArray(s.contacts.id, Object.values(ids)))).map((r) => [r.name, r.kind])));

  it("works out the type from jobs, company and source; a type set by hand wins", async () => {
    expect(await kinds()).toEqual({ client: "CLIENT", past: "PAST_CLIENT", lead: "LEAD", caller: "LEAD", vendor: "VENDOR", partner: "PARTNER", other: "OTHER", handset: "PARTNER" });
  });

  it("filters: open job, and no contact in N days", async () => {
    const pick = (cond: ReturnType<typeof sql>) =>
      va.as(async (tx) => (await tx.select({ name: s.contacts.firstName }).from(s.contacts).where(and(inArray(s.contacts.id, Object.values(ids)), cond))).map((r) => r.name).sort());
    expect(await pick(hasOpenJobSql())).toEqual(["client", "handset", "lead"]);
    expect(await pick(quietSql(90))).not.toContain("client");
    expect(await pick(quietSql(90))).toContain("past");
  });

  it("staff can set and clear the type", async () => {
    await va.as((tx) => tx.update(s.contacts).set({ relationship: "VENDOR" }).where(eq(s.contacts.id, ids.other)));
    expect((await kinds()).other).toBe("VENDOR");
    await va.as((tx) => tx.update(s.contacts).set({ relationship: null }).where(eq(s.contacts.id, ids.other)));
    expect((await kinds()).other).toBe("OTHER");
  });
});
