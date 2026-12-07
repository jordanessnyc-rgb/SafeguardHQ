/** A person's properties: linked on the property page (with role) plus job sites, once each. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as s from "@/db/schema";
import { propertiesForContacts, propertyAddress } from "@/lib/contacts/properties";
import { createUser, hasTestDb, setupTestDb, type TestDb, type TestUser } from "../helpers/db";

describe("propertyAddress", () => {
  it("adds the unit", () => {
    expect(propertyAddress({ address: "101-41 109 STREET", unit: "BSMT" })).toBe("101-41 109 STREET #BSMT");
    expect(propertyAddress({ address: "122 1 AVENUE", unit: null })).toBe("122 1 AVENUE");
  });
});

describe.skipIf(!hasTestDb)("propertiesForContacts", () => {
  let t: TestDb;
  let va: TestUser;
  beforeAll(async () => {
    t = await setupTestDb();
    va = await createUser(t, "VA");
  });
  afterAll(async () => t?.close());

  it("merges linked properties and job sites, keeps the role, and skips removed links", async () => {
    const [titon, other] = await t.db.insert(s.contacts).values([{ firstName: "Titon", lastName: "Acharjee" }, { firstName: "Nobody" }]).returning();
    const [bsmt, second, old, jobOnly] = await t.db
      .insert(s.properties)
      .values([{ addressLine: "101-41 109 STREET", unit: "BSMT" }, { addressLine: "20 MAIN STREET" }, { addressLine: "1 OLD ROAD" }, { addressLine: "5 JOB AVENUE" }])
      .returning();
    await t.db.insert(s.propertyRoles).values([
      { propertyId: bsmt.id, contactId: titon.id, role: "OWNER" },
      { propertyId: second.id, contactId: titon.id, role: "TENANT" },
      { propertyId: old.id, contactId: titon.id, role: "OWNER", active: false },
    ]);
    await t.db.insert(s.jobs).values([
      { serviceCode: "MOLD_ASSESS", pipelineKey: "INSPECTION", stage: "LEAD", propertyId: bsmt.id, clientContactId: titon.id },
      { serviceCode: "MOLD_ASSESS", pipelineKey: "INSPECTION", stage: "LEAD", propertyId: jobOnly.id, clientContactId: titon.id },
    ]);
    const map = await va.as((tx) => propertiesForContacts(tx, [titon.id, other.id]));
    const props = map.get(titon.id)!;
    expect(props.map((p) => [propertyAddress(p), p.role]).sort()).toEqual([
      ["101-41 109 STREET #BSMT", "OWNER"],
      ["20 MAIN STREET", "TENANT"],
      ["5 JOB AVENUE", null],
    ]);
    expect(map.get(other.id)).toBeUndefined();
  });
});
