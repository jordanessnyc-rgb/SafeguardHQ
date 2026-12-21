/**
 * Type tags: every person carries a tag matching their type on the People page ("Client", "Lead",
 * "Past client", "Partner", "Vendor / sub"), so the Tags workspace and tag filters can list them.
 * The worker re-syncs these every hour: the matching tag is added, and a type tag that no longer
 * fits (e.g. a client who became a past client) is taken off. "Other" gets no tag.
 */
import { sql } from "drizzle-orm";
import type { Db, Tx } from "@/lib/db";
import { findOrCreateTag, type TagColor } from "@/lib/tags";
import { KIND_LABEL, kindSql, type ContactKind } from "./kind";

export const TYPE_TAGS: { kind: ContactKind; color: TagColor }[] = [
  { kind: "CLIENT", color: "green" },
  { kind: "LEAD", color: "amber" },
  { kind: "PAST_CLIENT", color: "gray" },
  { kind: "PARTNER", color: "blue" },
  { kind: "VENDOR", color: "purple" },
];

export async function syncTypeTags(conn: Db | Tx): Promise<{ added: number; removed: number }> {
  let added = 0;
  let removed = 0;
  for (const { kind, color } of TYPE_TAGS) {
    const tag = await findOrCreateTag(conn, KIND_LABEL[kind], color);
    const ins = await conn.execute(sql`
      insert into contact_tags (tag_id, contact_id)
      select ${tag.id}, contacts.id from contacts
      where contacts.archived_at is null and ${kindSql()} = ${kind}
      on conflict do nothing`);
    const del = await conn.execute(sql`
      delete from contact_tags ct using contacts
      where ct.tag_id = ${tag.id} and ct.contact_id = contacts.id
        and (contacts.archived_at is not null or ${kindSql()} <> ${kind})`);
    added += Number((ins as { rowCount?: number }).rowCount ?? 0);
    removed += Number((del as { rowCount?: number }).rowCount ?? 0);
  }
  return { added, removed };
}
