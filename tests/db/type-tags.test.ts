/** People's type tags follow their type: added when it fits, taken off when it no longer does. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import * as s from "@/db/schema";
import { syncTypeTags } from "@/lib/contacts/type-tags";
import { hasTestDb, setupTestDb, type TestDb } from "../helpers/db";

describe.skipIf(!hasTestDb)("type tags", () => {
  let t: TestDb;
  beforeAll(async () => {
    t = await setupTestDb();
  });
  afterAll(async () => t?.close());

  const tagNames = async (contactId: string) =>
    (
      await t.db
        .select({ name: s.tags.name })
        .from(s.contactTags)
        .innerJoin(s.tags, eq(s.tags.id, s.contactTags.tagId))
        .where(eq(s.contactTags.contactId, contactId))
    )
      .map((r) => r.name)
      .sort();

  it("tags clients, past clients and leads by type; nothing for Other; re-syncs when the type changes", async () => {
    const [client] = await t.db.insert(s.contacts).values({ firstName: "Cara", lastName: "Client" }).returning();
    const [past] = await t.db.insert(s.contacts).values({ firstName: "Paul", lastName: "Past" }).returning();
    const [lead] = await t.db.insert(s.contacts).values({ firstName: "Lea", lastName: "Lead", source: "WEB_FORM" }).returning();
    const [other] = await t.db.insert(s.contacts).values({ firstName: "Otto", lastName: "Other" }).returning();
    await t.db.insert(s.jobs).values({ serviceCode: "MOLD_ASSESS", pipelineKey: "INSPECTION", stage: "PAID", clientContactId: client.id });
    const [old] = await t.db.insert(s.jobs).values({ serviceCode: "MOLD_ASSESS", pipelineKey: "INSPECTION", stage: "PAID", clientContactId: past.id }).returning();
    await t.db.execute(sql`update jobs set created_at = now() - interval '2 years', stage_entered_at = now() - interval '2 years', delivered_at = null where id = ${old.id}`);

    await syncTypeTags(t.db);
    expect(await tagNames(client.id)).toEqual(["Client"]);
    expect(await tagNames(past.id)).toEqual(["Past client"]);
    expect(await tagNames(lead.id)).toEqual(["Lead"]);
    expect(await tagNames(other.id)).toEqual([]);

    // Set by hand on the contact page → the tag follows; running again changes nothing else.
    await t.db.update(s.contacts).set({ relationship: "PAST_CLIENT" }).where(eq(s.contacts.id, client.id));
    await syncTypeTags(t.db);
    expect(await tagNames(client.id)).toEqual(["Past client"]);
    expect(await syncTypeTags(t.db)).toEqual({ added: 0, removed: 0 });
  });
});
