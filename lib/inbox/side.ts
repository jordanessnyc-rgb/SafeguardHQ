/**
 * Internal notes and tasks shown under an open message (Messages page). No new tables:
 *  - a note is an `activities` row (type NOTE, direction INTERNAL) with `raw.aboutActivityId`, plus the
 *    message's contact/job so it also shows on their timelines. Nothing in the CRM sends activities, so a
 *    note never reaches the client.
 *  - a task is a normal `tasks` row linked to the message's contact/job, with a link back to the message
 *    in its description (`/inbox?…id=<message id>`), so it also shows on Tasks and the contact page.
 * Runs in the viewer's RLS transaction.
 */
import { and, desc, eq, ilike, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import { schema as s, type Tx } from "@/lib/db";

export type MessageRef = { id: string; contactId: string | null; jobId: string | null };

export const messageLink = (id: string) => `/inbox?box=inbox&id=${id}`;
const linkMarker = (id: string) => `id=${id}`;

export async function loadMessageSide(tx: Tx, a: MessageRef) {
  const about = sql`coalesce(${s.activities.raw}, '{}'::jsonb)->>'aboutActivityId' = ${a.id}`;
  const notes = await tx
    .select({ id: s.activities.id, body: s.activities.body, sensitive: s.activities.sensitive, at: s.activities.occurredAt, authorName: s.profiles.fullName, onThis: sql<boolean>`coalesce(${about}, false)`, mentions: sql<string[]>`coalesce(array(select jsonb_array_elements_text(coalesce(${s.activities.raw}, '{}'::jsonb)->'mentions')), '{}')` })
    .from(s.activities)
    .leftJoin(s.profiles, eq(s.profiles.userId, s.activities.createdBy))
    .where(and(eq(s.activities.type, "NOTE"), or(about, a.contactId ? eq(s.activities.contactId, a.contactId) : undefined, a.jobId ? eq(s.activities.jobId, a.jobId) : undefined)))
    .orderBy(desc(s.activities.occurredAt))
    .limit(10);

  const linked: SQL[] = [ilike(s.tasks.description, `%${linkMarker(a.id)}%`)];
  if (a.contactId) linked.push(eq(s.tasks.contactId, a.contactId));
  if (a.jobId) linked.push(eq(s.tasks.jobId, a.jobId));
  const tasks = await tx
    .select({ id: s.tasks.id, title: s.tasks.title, dueAt: s.tasks.dueAt, status: s.tasks.status, assignee: s.tasks.assignee, assigneeName: s.profiles.fullName })
    .from(s.tasks)
    .leftJoin(s.profiles, eq(s.profiles.userId, s.tasks.assignee))
    .where(and(isNull(s.tasks.archivedAt), inArray(s.tasks.status, ["OPEN", "IN_PROGRESS", "DONE"]), or(...linked)))
    .orderBy(sql`${s.tasks.status} = 'DONE'`, sql`${s.tasks.dueAt} asc nulls last`)
    .limit(12);

  return { notes, tasks, staff: await officeStaff(tx) };
}

/** The office team (owner + VAs): who can be assigned tasks and @tagged in notes. */
export async function officeStaff(tx: Tx) {
  const rows = await tx
    .select({ id: s.profiles.userId, name: s.profiles.fullName, email: s.profiles.email })
    .from(s.profiles)
    .where(sql`${s.profiles.role} in ('OWNER', 'VA')`)
    .orderBy(s.profiles.fullName);
  return rows.map((p) => ({ id: p.id, name: p.name ?? p.email ?? "Team member" }));
}

export type StaffMember = { id: string; name: string };
const escapeRe = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Short name used for @tags: first name when it's unique on the team, otherwise the full name. */
export function tagName(m: StaffMember, team: StaffMember[]) {
  const first = m.name.split(/\s+/)[0];
  return team.filter((o) => o.name.split(/\s+/)[0].toLowerCase() === first.toLowerCase()).length === 1 ? first : m.name;
}

/** Who a note tags: "@Full Name", or "@First" when that first name is unique on the team. */
export function findMentions(body: string, team: StaffMember[]): string[] {
  const found = team.filter((m) => {
    const names = [m.name, tagName(m, team)];
    return names.some((n) => new RegExp(`(^|[^\\w@])@${escapeRe(n)}(?![\\w])`, "i").test(body));
  });
  return found.map((m) => m.id);
}

export type MessageSide = Awaited<ReturnType<typeof loadMessageSide>>;

/** Adds an internal note about a message. Refused on AIRnyc / sealed messages (CLAUDE.md rule 5). */
export async function addMessageNote(tx: Tx, activityId: string, body: string, authorId?: string) {
  const [a] = await tx
    .select({ id: s.activities.id, contactId: s.activities.contactId, jobId: s.activities.jobId, propertyId: s.activities.propertyId, brand: s.activities.brand, sensitive: s.activities.sensitive, airnycCaseId: s.activities.airnycCaseId })
    .from(s.activities)
    .where(eq(s.activities.id, activityId));
  if (!a) throw new Error("That message no longer exists.");
  if (a.sensitive || a.airnycCaseId) throw new Error("Notes aren't available on AIRnyc messages. Add them in the AIRnyc case.");
  // Tagged teammates (never the author) see the message under "@ Mentions" until they open it.
  const mentions = findMentions(body, await officeStaff(tx)).filter((id) => id !== authorId);
  const [note] = await tx
    .insert(s.activities)
    .values({ type: "NOTE", direction: "INTERNAL", contactId: a.contactId, jobId: a.jobId, propertyId: a.propertyId, brand: a.brand, body, triageStatus: "SKIPPED", raw: { aboutActivityId: a.id, mentions } })
    .returning({ id: s.activities.id });
  return note.id;
}

/** Creates a task from a message, linked to its contact/job and back to the message. */
export async function addMessageTask(tx: Tx, activityId: string, t: { title: string; dueAt?: Date; assignee: string }) {
  const [a] = await tx
    .select({ id: s.activities.id, contactId: s.activities.contactId, jobId: s.activities.jobId, propertyId: s.activities.propertyId, airnycCaseId: s.activities.airnycCaseId, subject: s.activities.subject, sensitive: s.activities.sensitive, type: s.activities.type })
    .from(s.activities)
    .where(eq(s.activities.id, activityId));
  if (!a) throw new Error("That message no longer exists.");
  const about = a.sensitive ? "an AIRnyc message" : a.type === "SMS" ? "a text message" : `"${(a.subject ?? "(no subject)").slice(0, 120)}"`;
  const [task] = await tx
    .insert(s.tasks)
    .values({
      title: t.title,
      dueAt: t.dueAt,
      assignee: t.assignee,
      source: "MANUAL",
      contactId: a.contactId,
      jobId: a.jobId,
      propertyId: a.propertyId,
      airnycCaseId: a.airnycCaseId,
      description: `From ${about}: ${messageLink(a.id)}`,
    })
    .returning({ id: s.tasks.id });
  return task.id;
}
