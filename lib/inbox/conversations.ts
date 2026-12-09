/**
 * One conversation per person/company on the Messages page (Inbox, Sent, Archived). No new tables:
 * the conversation is computed from each message.
 *   g:<group id>        — a group text (several outside numbers): one conversation for the group
 *   c:<contact id>      — linked to a CRM contact: everything with that person
 *   p:<phone>           — texts/calls with a number not in the CRM
 *   d:<domain>          — email with a company not in the CRM: everything from @vercel.com together
 *                         (sub-domains folded in: notifications.vercel.com → vercel.com)
 *   e:<address>         — personal mailboxes (gmail, yahoo…) and our own domain stay one per address
 *   m:<message id>      — nothing to group on
 */
import { and, eq, ilike, isNull, or, sql, type SQL } from "drizzle-orm";
import { schema as s } from "@/lib/db";

/** Mail providers shared by unrelated people, plus our own domain: never grouped by domain. */
export const PERSONAL_DOMAINS = [
  "gmail.com", "googlemail.com", "yahoo.com", "ymail.com", "aol.com", "outlook.com", "hotmail.com", "live.com", "msn.com",
  "icloud.com", "me.com", "mac.com", "verizon.net", "optonline.net", "comcast.net", "att.net", "sbcglobal.net", "protonmail.com",
  "proton.me", "gmx.com", "mail.com", "zoho.com", "ess-nyc.com",
];

/** The other party's address: the sender for incoming messages, the first recipient for sent ones. */
const counterpart = sql`lower(trim(case when ${s.activities.direction} = 'INBOUND' then ${s.activities.fromAddress} else split_part(coalesce(${s.activities.toAddress}, ''), ',', 1) end))`;
const email = sql`substring(${counterpart} from '[^<>\\s",]+@[^<>\\s",]+')`;
const domain = sql`regexp_replace(split_part(${email}, '@', 2), '^.*\\.([^.]+\\.[^.]+)$', '\\1')`;

export const conversationKeySql: SQL<string> = sql<string>`case
  when ${s.activities.groupKey} is not null then 'g:' || ${s.activities.groupKey}
  when ${s.activities.contactId} is not null then 'c:' || ${s.activities.contactId}::text
  when ${s.activities.type} in ('SMS', 'CALL') and nullif(${counterpart}, '') is not null then 'p:' || ${counterpart}
  when ${email} is not null and ${domain} <> all(${sql.raw(`array[${PERSONAL_DOMAINS.map((d) => `'${d}'`).join(",")}]`)}) then 'd:' || ${domain}
  when ${email} is not null then 'e:' || ${email}
  else 'm:' || ${s.activities.id}::text
end`;

/**
 * "Messages in this conversation", fast: a cheap filter on plain columns first (so the database can skip
 * most rows), then the exact rule.
 */
export function conversationWhere(key: string): SQL {
  const v = key.slice(2);
  const exact = sql`${conversationKeySql} = ${key}`;
  const like = `%${v.replace(/[\\%]/g, "\\$&")}%`;
  if (key.startsWith("g:")) return eq(s.activities.groupKey, v);
  // A person's own thread leaves out the group texts they are in.
  if (key.startsWith("c:")) return and(eq(s.activities.contactId, v), isNull(s.activities.groupKey))!;
  if (key.startsWith("m:")) return eq(s.activities.id, v);
  return and(or(ilike(s.activities.fromAddress, like), ilike(s.activities.toAddress, like)), exact)!;
}

/** Same rule in TypeScript (tests and labels). */
export function conversationKey(m: { id: string; contactId: string | null; type: string; direction: string | null; fromAddress: string | null; toAddress: string | null; groupKey?: string | null }): string {
  if (m.groupKey) return `g:${m.groupKey}`;
  if (m.contactId) return `c:${m.contactId}`;
  const cp = ((m.direction === "INBOUND" ? m.fromAddress : (m.toAddress ?? "").split(",")[0]) ?? "").trim().toLowerCase();
  if ((m.type === "SMS" || m.type === "CALL") && cp) return `p:${cp}`;
  const mail = cp.match(/[^<>\s",]+@[^<>\s",]+/)?.[0];
  if (mail) {
    const d = mail.split("@")[1].replace(/^.*\.([^.]+\.[^.]+)$/, "$1");
    return PERSONAL_DOMAINS.includes(d) ? `e:${mail}` : `d:${d}`;
  }
  return `m:${m.id}`;
}

export type ConvHead = { id: string; key: string; count: number; unread: number };

/** Groups messages (newest first) into conversations: the newest message of each is its head. */
export function groupConversations(rows: { id: string; key: string; unread: boolean }[], limit: number): { heads: ConvHead[]; total: number } {
  const byKey = new Map<string, ConvHead>();
  for (const r of rows) {
    const g = byKey.get(r.key);
    if (g) {
      g.count++;
      if (r.unread) g.unread++;
    } else byKey.set(r.key, { id: r.id, key: r.key, count: 1, unread: r.unread ? 1 : 0 });
  }
  const heads = [...byKey.values()];
  return { heads: heads.slice(0, limit), total: heads.length };
}

/** For a company conversation (d:vercel.com), a readable name when nobody's name is on the mail. */
export function domainLabel(key: string): string | null {
  return key.startsWith("d:") ? key.slice(2) : null;
}
