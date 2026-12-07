/**
 * A person's properties: the ones they're linked to on a property page (owner, manager, tenant…) and
 * the ones where they're the client on a job. Shown under the person in the People list and on their
 * contact page. Runs in the viewer's RLS transaction.
 */
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { schema as s, type Tx } from "@/lib/db";

export type ContactProperty = {
  id: string;
  address: string;
  unit: string | null;
  borough: string | null;
  /** The role from the property page; null when the person is only the client on a job there. */
  role: (typeof s.propertyRoleEnum.enumValues)[number] | null;
};

/** "101-41 109 STREET #BSMT" */
export const propertyAddress = (p: Pick<ContactProperty, "address" | "unit">) =>
  `${p.address}${p.unit ? ` #${p.unit}` : ""}`;

export async function propertiesForContacts(
  tx: Tx,
  contactIds: string[],
): Promise<Map<string, ContactProperty[]>> {
  const out = new Map<string, ContactProperty[]>();
  if (!contactIds.length) return out;
  const cols = {
    id: s.properties.id,
    address: s.properties.addressLine,
    unit: s.properties.unit,
    borough: s.properties.borough,
  };
  // One after the other: both run on the same transaction's connection.
  const linked = await tx
    .select({
      contactId: s.propertyRoles.contactId,
      role: s.propertyRoles.role,
      ...cols,
    })
    .from(s.propertyRoles)
    .innerJoin(s.properties, eq(s.properties.id, s.propertyRoles.propertyId))
    .where(
      and(
        inArray(s.propertyRoles.contactId, contactIds),
        eq(s.propertyRoles.active, true),
        isNull(s.properties.archivedAt),
      ),
    )
    .orderBy(asc(s.properties.addressLine));
  const fromJobs = await tx
    .selectDistinct({ contactId: s.jobs.clientContactId, ...cols })
    .from(s.jobs)
    .innerJoin(s.properties, eq(s.properties.id, s.jobs.propertyId))
    .where(
      and(
        inArray(s.jobs.clientContactId, contactIds),
        isNull(s.jobs.archivedAt),
        isNull(s.properties.archivedAt),
      ),
    )
    .orderBy(asc(s.properties.addressLine));
  const add = (contactId: string | null, p: ContactProperty) => {
    if (!contactId) return;
    const list = out.get(contactId) ?? [];
    if (!list.some((x) => x.id === p.id)) list.push(p);
    out.set(contactId, list);
  };
  for (const { contactId, ...p } of linked) add(contactId, p);
  for (const { contactId, ...p } of fromJobs)
    add(contactId, { ...p, role: null });
  return out;
}
