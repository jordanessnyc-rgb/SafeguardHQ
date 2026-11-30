/** Messages grouped into one conversation per contact / company / number (no new tables). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, asc, inArray } from "drizzle-orm";
import * as s from "@/db/schema";
import { conversationKey, conversationKeySql, groupConversations } from "@/lib/inbox/conversations";
import { showWhere } from "@/lib/inbox/flags";
import { createUser, hasTestDb, setupTestDb, type TestDb, type TestUser } from "../helpers/db";

const m = (o: Partial<Parameters<typeof conversationKey>[0]>) => ({ id: "x", contactId: null, type: "EMAIL_IN", direction: "INBOUND", fromAddress: null, toAddress: null, ...o });

describe("conversationKey", () => {
  it("contact wins; companies by domain (sub-domains folded); personal mail and ESS by address; numbers by number", () => {
    expect(conversationKey(m({ contactId: "c1", fromAddress: "a@vercel.com" }))).toBe("c:c1");
    expect(conversationKey(m({ fromAddress: "notifications@vercel.com" }))).toBe("d:vercel.com");
    expect(conversationKey(m({ fromAddress: "No-Reply@Mail.Vercel.com" }))).toBe("d:vercel.com");
    expect(conversationKey(m({ direction: "OUTBOUND", type: "EMAIL_OUT", toAddress: "billing@vercel.com, x@y.com" }))).toBe("d:vercel.com");
    expect(conversationKey(m({ fromAddress: "pat@gmail.com" }))).toBe("e:pat@gmail.com");
    expect(conversationKey(m({ fromAddress: "jordan@ess-nyc.com" }))).toBe("e:jordan@ess-nyc.com");
    expect(conversationKey(m({ type: "SMS", fromAddress: "+19175550111" }))).toBe("p:+19175550111");
    expect(conversationKey(m({ id: "z" }))).toBe("m:z");
  });

  it("groups newest-first rows; head is the newest; counts and unread per conversation", () => {
    const g = groupConversations(
      [
        { id: "1", key: "d:vercel.com", unread: true },
        { id: "2", key: "e:pat@gmail.com", unread: false },
        { id: "3", key: "d:vercel.com", unread: true },
        { id: "4", key: "d:vercel.com", unread: false },
      ],
      100,
    );
    expect(g.total).toBe(2);
    expect(g.heads).toEqual([
      { id: "1", key: "d:vercel.com", count: 3, unread: 2 },
      { id: "2", key: "e:pat@gmail.com", count: 1, unread: 0 },
    ]);
  });
});

describe.skipIf(!hasTestDb)("conversation key in SQL", () => {
  let t: TestDb;
  let va: TestUser;
  let contactId: string;
  beforeAll(async () => {
    t = await setupTestDb();
    va = await createUser(t, "VA");
    const [c] = await t.db.insert(s.contacts).values({ firstName: "Maria" }).returning();
    contactId = c.id;
  });
  afterAll(async () => t?.close());

  it("matches the TypeScript rule row by row, and Not in CRM = no contact", async () => {
    const rows = await t.db
      .insert(s.activities)
      .values([
        { type: "EMAIL_IN", direction: "INBOUND", fromAddress: "notifications@vercel.com", subject: "a" },
        { type: "EMAIL_IN", direction: "INBOUND", fromAddress: "no-reply@mail.vercel.com", subject: "b" },
        { type: "EMAIL_OUT", direction: "OUTBOUND", toAddress: "billing@vercel.com, ops@vercel.com", subject: "c" },
        { type: "EMAIL_IN", direction: "INBOUND", fromAddress: "pat@gmail.com", subject: "d" },
        { type: "EMAIL_IN", direction: "INBOUND", fromAddress: "sam@gmail.com", subject: "e" },
        { type: "SMS", direction: "INBOUND", fromAddress: "+19175550111", body: "f" },
        { type: "SMS", direction: "OUTBOUND", toAddress: "+19175550111", body: "g" },
        { type: "EMAIL_IN", direction: "INBOUND", contactId, fromAddress: "maria@gmail.com", subject: "h" },
        { type: "SMS", direction: "INBOUND", contactId, fromAddress: "+17185550142", body: "i" },
        { type: "EMAIL_IN", direction: "INBOUND", subject: "no address" },
      ])
      .returning();
    const ids = rows.map((r) => r.id);
    const keyed = await va.as((tx) => tx.select({ id: s.activities.id, key: conversationKeySql }).from(s.activities).where(inArray(s.activities.id, ids)).orderBy(asc(s.activities.createdAt)));
    for (const r of rows) expect(keyed.find((k) => k.id === r.id)!.key).toBe(conversationKey(r));
    const keys = new Set(keyed.map((k) => k.key));
    expect(keys.size).toBe(6); // vercel ×3, pat, sam, the number ×2, Maria ×2, the address-less one
    const unknown = await va.as((tx) => tx.select({ id: s.activities.id }).from(s.activities).where(and(inArray(s.activities.id, ids), showWhere("unknown", va.id))));
    expect(unknown).toHaveLength(8);
  });
});
