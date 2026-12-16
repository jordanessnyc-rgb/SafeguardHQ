/**
 * The Quo contacts check: compares the contact list in Quo with itself (duplicates, missing details,
 * odd numbers) and with the people in the CRM. Pure: give it both lists, get a report. Read-only by
 * design; nothing here writes to Quo or to the CRM.
 */
import type { QuoContact } from "@/lib/integrations/quo";
import { formatPhone, toE164 } from "@/lib/phone";

export type CrmPerson = { id: string; firstName: string | null; lastName: string | null; phones: string[]; emails: string[] };

export type QuoRow = { id: string; name: string; company: string; phones: string[]; emails: string[]; source: string };
export type CheckReport = {
  total: number;
  /** The same phone number on more than one Quo contact. */
  samePhone: { phone: string; contacts: QuoRow[] }[];
  /** The same email on more than one Quo contact (and not already listed under samePhone). */
  sameEmail: { email: string; contacts: QuoRow[] }[];
  /** The same name and company more than once, with different numbers. */
  sameName: { name: string; contacts: QuoRow[] }[];
  noName: QuoRow[];
  noPhone: QuoRow[];
  /** A number Quo holds that isn't a complete phone number. */
  badPhone: { contact: QuoRow; value: string }[];
  /** In Quo, but none of its numbers belongs to anyone in the CRM. */
  notInCrm: QuoRow[];
  /** The number matches someone in the CRM, but the names differ. */
  nameDiffers: { contact: QuoRow; crmId: string; crmName: string; phone: string }[];
  /** People in the CRM with a phone number that Quo has no contact for. */
  crmNotInQuo: { id: string; name: string; phones: string[] }[];
};

const clean = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

export function quoRow(c: QuoContact): QuoRow {
  const f = c.defaultFields ?? {};
  const raw = (f.phoneNumbers ?? []).map((p) => clean(p.value)).filter(Boolean);
  return {
    id: c.id,
    name: [clean(f.firstName), clean(f.lastName)].filter(Boolean).join(" "),
    company: clean(f.company),
    // A number we can read is kept in standard form; one we can't is kept as typed so it can be shown.
    phones: [...new Set(raw.map((p) => toE164(p) ?? p))],
    emails: [...new Set((f.emails ?? []).map((e) => clean(e.value).toLowerCase()).filter(Boolean))],
    source: clean(c.source) || "Quo",
  };
}

function groups<T>(rows: QuoRow[], keysOf: (r: QuoRow) => string[], make: (k: string, contacts: QuoRow[]) => T): T[] {
  const by = new Map<string, QuoRow[]>();
  for (const r of rows) for (const k of new Set(keysOf(r))) by.set(k, [...(by.get(k) ?? []), r]);
  return [...by.entries()].filter(([, v]) => v.length > 1).sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0])).map(([k, v]) => make(k, v));
}

/**
 * Two names "agree" when they share a word of three letters or more ("Sam Sample" and "Samuel Sample",
 * "Dana Demo" and "Demo, Dana"). Deliberately loose: this list is for names that are plainly someone else.
 */
function namesAgree(a: string, b: string) {
  const words = (s: string) => new Set(s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3));
  const x = words(a);
  return [...words(b)].some((w) => x.has(w));
}

export function checkContacts(quo: QuoContact[], crm: CrmPerson[]): CheckReport {
  const rows = quo.map(quoRow);
  const valid = (p: string) => /^\+\d{8,15}$/.test(p);

  const samePhone = groups(rows, (r) => r.phones.filter(valid), (phone, contacts) => ({ phone, contacts }));
  const inPhoneDup = new Set(samePhone.flatMap((g) => g.contacts.map((c) => c.id)));
  const sameEmail = groups(rows, (r) => r.emails, (email, contacts) => ({ email, contacts })).filter((g) => !g.contacts.every((c) => inPhoneDup.has(c.id)));
  const listed = new Set([...inPhoneDup, ...sameEmail.flatMap((g) => g.contacts.map((c) => c.id))]);
  const sameName = groups(rows.filter((r) => r.name), (r) => [`${key(r.name)}|${key(r.company)}`], (_k, contacts) => ({ name: [contacts[0].name, contacts[0].company].filter(Boolean).join(" · "), contacts })).filter((g) => !g.contacts.every((c) => listed.has(c.id)));

  const crmByPhone = new Map<string, CrmPerson>();
  for (const p of crm) for (const ph of p.phones) if (!crmByPhone.has(ph)) crmByPhone.set(ph, p);
  const crmName = (p: CrmPerson) => [clean(p.firstName), clean(p.lastName)].filter(Boolean).join(" ");

  const notInCrm: QuoRow[] = [];
  const nameDiffers: CheckReport["nameDiffers"] = [];
  for (const r of rows) {
    const numbers = r.phones.filter(valid);
    if (!numbers.length) continue; // listed under noPhone / badPhone instead
    const hit = numbers.map((ph) => [ph, crmByPhone.get(ph)] as const).find(([, p]) => p);
    if (!hit) notInCrm.push(r);
    else if (r.name && crmName(hit[1]!) && !namesAgree(r.name, crmName(hit[1]!)) && !namesAgree(r.company, crmName(hit[1]!))) nameDiffers.push({ contact: r, crmId: hit[1]!.id, crmName: crmName(hit[1]!) || "(no name)", phone: hit[0] });
  }
  const quoPhones = new Set(rows.flatMap((r) => r.phones));
  const crmNotInQuo = crm.filter((p) => p.phones.length && !p.phones.some((ph) => quoPhones.has(ph))).map((p) => ({ id: p.id, name: crmName(p) || "(no name)", phones: p.phones }));

  return {
    total: rows.length,
    samePhone,
    sameEmail,
    sameName,
    noName: rows.filter((r) => !r.name && !r.company),
    noPhone: rows.filter((r) => r.phones.length === 0),
    badPhone: rows.flatMap((r) => r.phones.filter((p) => !valid(p)).map((value) => ({ contact: r, value }))),
    notInCrm,
    nameDiffers,
    crmNotInQuo,
  };
}

const csvCell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
/** The whole report as one CSV: a row per finding, so it opens in Excel and can be filtered by "Finding". */
export function reportCsv(r: CheckReport): string {
  const out: string[][] = [["Finding", "Group", "Name", "Company", "Phones", "Emails", "Note"]];
  const add = (finding: string, group: string, c: QuoRow, note = "") => out.push([finding, group, c.name, c.company, c.phones.map((p) => (p.startsWith("+") ? formatPhone(p) : p)).join("; "), c.emails.join("; "), note]);
  for (const g of r.samePhone) for (const c of g.contacts) add("Same phone number", formatPhone(g.phone), c);
  for (const g of r.sameEmail) for (const c of g.contacts) add("Same email", g.email, c);
  for (const g of r.sameName) for (const c of g.contacts) add("Same name", g.name, c);
  for (const c of r.noName) add("No name", "", c);
  for (const c of r.noPhone) add("No phone number", "", c);
  for (const b of r.badPhone) add("Incomplete phone number", "", b.contact, b.value);
  for (const n of r.nameDiffers) add("Name differs from the CRM", formatPhone(n.phone), n.contact, `CRM has: ${n.crmName}`);
  for (const c of r.notInCrm) add("In Quo, not in the CRM", "", c);
  for (const p of r.crmNotInQuo) out.push(["In the CRM, not in Quo", "", p.name, "", p.phones.map(formatPhone).join("; "), "", ""]);
  return out.map((row) => row.map(csvCell).join(",")).join("\n");
}
