/**
 * Contacts import (CSV) and export. No new tables:
 *  - columns are matched by name, so our own export, our template, and exports from Google Contacts,
 *    Outlook and GoHighLevel all work ("First Name", "E-mail 1 - Value", "Business Name", …);
 *  - every row is checked first (preview), then only the new ones are saved;
 *  - a row is a duplicate when one of its emails or phones already belongs to a contact (or to an earlier row
 *    in the same file), so importing the same file twice adds nothing;
 *  - a company that isn't in the CRM yet is created as an organization.
 * Runs in the viewer's RLS transaction.
 */
import { and, asc, isNull, sql } from "drizzle-orm";
import { schema as s, type Tx } from "@/lib/db";
import { toE164 } from "@/lib/phone";

export const MAX_ROWS = 2000;
export const EXPORT_COLUMNS = ["First Name", "Last Name", "Company", "Title", "Email", "Email 2", "Phone", "Phone 2", "Preferred Channel", "Do Not Contact", "Notes"] as const;

/** RFC 4180 CSV → rows of cells. Handles quotes, "" escapes, newlines inside quotes, CRLF, a UTF-8 BOM and ";" files. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, "");
  const firstLine = src.slice(0, src.search(/\r?\n|$/));
  const sep = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const endCell = () => {
    row.push(cell);
    cell = "";
  };
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell === "") quoted = true;
    else if (c === sep) endCell();
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      endCell();
      rows.push(row);
      row = [];
    } else cell += c;
  }
  if (cell !== "" || row.length) {
    endCell();
    rows.push(row);
  }
  return rows.filter((r) => r.some((x) => x.trim() !== ""));
}

type Field = "first" | "last" | "full" | "company" | "title" | "email" | "phone" | "channel" | "dnc" | "notes";
const norm = (h: string) => h.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Which of our fields a column is, from its header (null = ignored). */
export function fieldFor(header: string): Field | null {
  const h = norm(header);
  if (!h) return null;
  if (/type$|label$/.test(h)) return null; // "E-mail 1 - Type", "Phone 1 - Label"
  if (["firstname", "first", "givenname", "fname"].includes(h)) return "first";
  if (["lastname", "last", "familyname", "surname", "lname"].includes(h)) return "last";
  if (["name", "fullname", "contactname", "displayname"].includes(h)) return "full";
  if (["company", "companyname", "organization", "organisation", "organizationname", "organization1name", "org", "businessname", "business"].includes(h)) return "company";
  if (["title", "jobtitle", "organizationtitle", "organization1title", "position", "role"].includes(h)) return "title";
  if (h.includes("email")) return "email";
  if (h.includes("phone") || h.includes("mobile") || h.includes("cell") || h === "tel" || h === "telephone") return "phone";
  if (["preferredchannel", "preferredcontact", "contactpreference"].includes(h)) return "channel";
  if (["donotcontact", "dnd", "donotdisturb", "optout", "unsubscribed"].includes(h)) return "dnc";
  if (["notes", "note", "comments", "description"].includes(h)) return "notes";
  return null;
}

export type ImportRow = {
  line: number;
  firstName: string | null;
  lastName: string | null;
  company: string | null;
  title: string | null;
  emails: string[];
  phones: string[];
  preferredChannel: "PHONE" | "SMS" | "EMAIL" | null;
  doNotContact: boolean;
  notes: string | null;
  status: "new" | "duplicate" | "error";
  reason?: string;
};

const EMAIL = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/;
const yes = (v: string) => /^(y|yes|true|1|x|on)$/i.test(v.trim());

/** Reads the file and checks every row against the CRM (and earlier rows): nothing is saved here. */
export async function planImport(tx: Tx, text: string): Promise<{ rows: ImportRow[]; ignoredColumns: string[]; error?: string }> {
  const table = parseCsv(text);
  if (table.length < 2) return { rows: [], ignoredColumns: [], error: "The file has no rows under the header line." };
  const [header, ...body] = table;
  if (body.length > MAX_ROWS) return { rows: [], ignoredColumns: [], error: `That's ${body.length} rows; import at most ${MAX_ROWS} at a time (split the file).` };
  const fields = header.map(fieldFor);
  if (!fields.some((f) => f === "first" || f === "last" || f === "full" || f === "email" || f === "phone"))
    return { rows: [], ignoredColumns: [], error: "Couldn't find name, email or phone columns. Use the template (Download template) or check the header line." };

  const rows: ImportRow[] = body.map((cells, i) => {
    const get = (f: Field) => cells.flatMap((v, c) => (fields[c] === f && v.trim() ? [v.trim()] : []));
    let first: string | null = get("first")[0] ?? null;
    let last: string | null = get("last")[0] ?? null;
    const full = get("full")[0];
    if (!first && !last && full) {
      const parts = full.split(/\s+/);
      first = parts[0];
      last = parts.length > 1 ? parts.slice(1).join(" ") : null;
    }
    const rawEmails = get("email").flatMap((v) => v.split(/[;,\s]+/)).map((e) => e.toLowerCase()).filter(Boolean);
    const rawPhones = get("phone").flatMap((v) => v.split(/[;,/]|\s{2,}/)).map((p) => p.trim()).filter(Boolean);
    const badEmail = rawEmails.find((e) => !EMAIL.test(e));
    const phones = rawPhones.map((p) => toE164(p));
    const badPhone = rawPhones.find((_, k) => !phones[k]);
    const ch = get("channel")[0]?.toUpperCase().replace(/[^A-Z]/g, "");
    const row: ImportRow = {
      line: i + 2,
      firstName: first?.slice(0, 200) ?? null,
      lastName: last?.slice(0, 200) ?? null,
      company: get("company")[0]?.slice(0, 300) ?? null,
      title: get("title")[0]?.slice(0, 200) ?? null,
      emails: [...new Set(rawEmails.filter((e) => EMAIL.test(e)))].slice(0, 10),
      phones: [...new Set(phones.filter((p): p is string => Boolean(p)))].slice(0, 10),
      preferredChannel: ch === "PHONE" || ch === "CALL" ? "PHONE" : ch === "SMS" || ch === "TEXT" ? "SMS" : ch === "EMAIL" ? "EMAIL" : null,
      doNotContact: get("dnc").some(yes),
      notes: get("notes").join("\n").slice(0, 10000) || null,
      status: "new",
    };
    if (!row.firstName && !row.lastName && !row.company && !row.emails.length && !row.phones.length) return { ...row, status: "error", reason: "Empty row: no name, company, email or phone." };
    if (badEmail) return { ...row, status: "error", reason: `"${badEmail}" isn't a valid email.` };
    if (badPhone) return { ...row, status: "error", reason: `"${badPhone}" isn't a valid phone number.` };
    return row;
  });

  // Duplicates: any email/phone already on a contact, or on an earlier row of this file.
  const emails = [...new Set(rows.flatMap((r) => r.emails))];
  const phones = [...new Set(rows.flatMap((r) => r.phones))];
  const existing = emails.length || phones.length
    ? await tx
        .select({ emails: s.contacts.emails, phones: s.contacts.phones, first: s.contacts.firstName, last: s.contacts.lastName })
        .from(s.contacts)
        .where(and(isNull(s.contacts.archivedAt), sql`(${s.contacts.emails} && ${sql.param(emails)}::text[] or ${s.contacts.phones} && ${sql.param(phones)}::text[])`))
    : [];
  const owner = new Map<string, string>();
  for (const c of existing) for (const k of [...c.emails.map((e) => e.toLowerCase()), ...c.phones]) owner.set(k, [c.first, c.last].filter(Boolean).join(" ") || "an existing contact");
  const seen = new Map<string, number>();
  for (const r of rows) {
    if (r.status !== "new") continue;
    const keys = [...r.emails, ...r.phones];
    const inCrm = keys.find((k) => owner.has(k));
    const inFile = keys.find((k) => seen.has(k));
    if (inCrm) Object.assign(r, { status: "duplicate", reason: `${inCrm} is already ${owner.get(inCrm)}'s.` });
    else if (inFile) Object.assign(r, { status: "duplicate", reason: `${inFile} is also on line ${seen.get(inFile)}.` });
    else for (const k of keys) seen.set(k, r.line);
  }
  return { rows, ignoredColumns: header.filter((h, i) => h.trim() && !fields[i]) };
}

/** Saves the "new" rows (companies matched by name, created when missing). Returns what was done. */
export async function runImport(tx: Tx, rows: ImportRow[]): Promise<{ created: number; orgsCreated: number }> {
  const todo = rows.filter((r) => r.status === "new");
  if (!todo.length) return { created: 0, orgsCreated: 0 };
  const orgs = await tx.select({ id: s.organizations.id, name: s.organizations.name }).from(s.organizations).where(isNull(s.organizations.archivedAt)).orderBy(asc(s.organizations.createdAt));
  const orgByName = new Map<string, string>();
  for (const o of orgs) if (!orgByName.has(o.name.trim().toLowerCase())) orgByName.set(o.name.trim().toLowerCase(), o.id);
  let orgsCreated = 0;
  for (const name of [...new Set(todo.map((r) => r.company?.trim()).filter((n): n is string => Boolean(n)))]) {
    if (orgByName.has(name.toLowerCase())) continue;
    const [o] = await tx.insert(s.organizations).values({ name }).returning({ id: s.organizations.id });
    orgByName.set(name.toLowerCase(), o.id);
    orgsCreated++;
  }
  for (let i = 0; i < todo.length; i += 200) {
    await tx.insert(s.contacts).values(
      todo.slice(i, i + 200).map((r) => ({
        firstName: r.firstName,
        lastName: r.lastName,
        title: r.title,
        orgId: r.company ? (orgByName.get(r.company.trim().toLowerCase()) ?? null) : null,
        emails: r.emails,
        phones: r.phones,
        preferredChannel: r.preferredChannel,
        doNotContact: r.doNotContact,
        notes: r.notes,
        source: "MANUAL" as const,
      })),
    );
  }
  return { created: todo.length, orgsCreated };
}

/** All active contacts as rows for the CSV export (same columns as the template, so it re-imports). */
export async function exportRows(tx: Tx): Promise<Record<string, unknown>[]> {
  const rows = await tx
    .select({ c: s.contacts, company: s.organizations.name })
    .from(s.contacts)
    .leftJoin(s.organizations, sql`${s.organizations.id} = ${s.contacts.orgId}`)
    .where(isNull(s.contacts.archivedAt))
    .orderBy(sql`${s.contacts.lastName} asc nulls last`, asc(s.contacts.firstName));
  return rows.map(({ c, company }) => ({
    "First Name": c.firstName,
    "Last Name": c.lastName,
    Company: company,
    Title: c.title,
    Email: c.emails[0],
    "Email 2": c.emails.slice(1).join("; "),
    Phone: c.phones[0],
    "Phone 2": c.phones.slice(1).join("; "),
    "Preferred Channel": c.preferredChannel,
    "Do Not Contact": c.doNotContact ? "Yes" : "",
    Notes: c.notes,
  }));
}

export const TEMPLATE_ROWS: Record<string, unknown>[] = [
  { "First Name": "Maria", "Last Name": "Lopez", Company: "Acme Management", Title: "Property Manager", Email: "maria@example.com", "Email 2": "", Phone: "(718) 555-0142", "Phone 2": "", "Preferred Channel": "SMS", "Do Not Contact": "", Notes: "Example row: delete before importing" },
];
