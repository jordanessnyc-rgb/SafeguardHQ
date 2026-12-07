/**
 * Contact type ("what is this person to ESS"): set by hand on the contact page, or worked out:
 *  - Vendor / sub: their company is a subcontractor or a lab;
 *  - Partner: their company is a referral partner or a government agency;
 *  - Client: a won job (signed or later) for them in the last 12 months;
 *  - Past client: a won job, but none in the last 12 months;
 *  - Lead: an open lead / proposal for them, or they reached us (web form, call, email, mailer, referral);
 *  - Other: everyone else (tenants, supers, people added by hand with no job).
 */
import { sql, type SQL } from "drizzle-orm";
import { schema as s } from "@/lib/db";
import { col } from "@/lib/db/sql";

export { CONTACT_KINDS, isContactKind, KIND_LABEL, KIND_PLURAL, KIND_STYLE, type ContactKind } from "./kind-labels";
import type { ContactKind } from "./kind-labels";

const WON = sql.raw(`('SIGNED','SCHEDULED','FIELD_COMPLETE','LAB_PENDING','DRAFTING','QA','DELIVERED','INVOICED','PAID','CLOSED','NEXT_CYCLE_SCHEDULED')`);
const OPEN_LEAD = sql.raw(`('LEAD','QUALIFIED','PROPOSAL_SENT')`);

/** The worked-out type, ignoring any type set by hand. */
export function autoKindSql(): SQL<ContactKind> {
  const id = col(s.contacts.id);
  const org = col(s.contacts.orgId);
  return sql<ContactKind>`(case
    when exists (select 1 from organizations o where o.id = ${org} and o.type in ('SUBCONTRACTOR','LAB')) then 'VENDOR'
    when exists (select 1 from organizations o where o.id = ${org} and o.type in ('REFERRAL_PARTNER','GOV_AGENCY')) then 'PARTNER'
    when exists (select 1 from jobs j where j.client_contact_id = ${id} and j.archived_at is null and j.stage in ${WON} and greatest(j.created_at, coalesce(j.delivered_at, j.created_at), j.stage_entered_at) > now() - interval '365 days') then 'CLIENT'
    when exists (select 1 from jobs j where j.client_contact_id = ${id} and j.archived_at is null and j.stage in ${WON}) then 'PAST_CLIENT'
    when exists (select 1 from jobs j where j.client_contact_id = ${id} and j.archived_at is null and j.stage in ${OPEN_LEAD}) then 'LEAD'
    when ${col(s.contacts.source)} in ('WEB_FORM','QUO','EMAIL','MAILER_CAMPAIGN','REFERRAL','ANGI') then 'LEAD'
    else 'OTHER' end)`;
}

/** The type shown and filtered on: the one set by hand, else the worked-out one. */
export function kindSql(): SQL<ContactKind> {
  return sql<ContactKind>`coalesce(${col(s.contacts.relationship)}::text, ${autoKindSql()})`;
}

/** Has a job that isn't finished, lost or archived. */
export function hasOpenJobSql(): SQL<boolean> {
  return sql<boolean>`exists (select 1 from jobs j where j.client_contact_id = ${col(s.contacts.id)} and j.archived_at is null and j.stage not in ('PAID','CLOSED','NEXT_CYCLE_SCHEDULED','LOST'))`;
}

/** No call, text, email or note with them in the last `days` days (or ever). */
export function quietSql(days: number): SQL<boolean> {
  return sql<boolean>`not exists (select 1 from activities a where a.contact_id = ${col(s.contacts.id)} and a.occurred_at > now() - make_interval(days => ${days}))`;
}
