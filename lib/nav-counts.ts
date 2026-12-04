/**
 * The menu's badge counts in ONE statement. The layout runs on every page view, and each statement is a
 * network round trip to the database, so the five separate counts this replaced cost every click.
 * Runs in the viewer's RLS transaction, like everything else they see.
 */
import { sql } from "drizzle-orm";
import { schema as s, type Tx } from "@/lib/db";
import { col } from "@/lib/db/sql";
import { unreadCountSql } from "@/lib/team/conversations";
import { nyDate, TZ } from "@/lib/time";

export type NavCounts = {
  /** My or unassigned open tasks due today or overdue (undated tasks don't nag). */
  tasks: number;
  /** Unread emails + unread texts/calls: the two numbers on the Messages Email | Phone switch. */
  inbox: number;
  /** New team-chat messages from others + unread mentions/assignments. */
  chat: number;
};

export async function navCounts(tx: Tx, me: string, now = new Date()): Promise<NavCounts> {
  const res = await tx.execute<{ tasks: number; email: number; phone: number; chat: number; notes: number }>(sql`
    select
      (select count(*)::int from ${s.tasks}
        where ${col(s.tasks.archivedAt)} is null and ${col(s.tasks.status)} in ('OPEN', 'IN_PROGRESS')
          and (${col(s.tasks.assignee)} = ${me} or ${col(s.tasks.assignee)} is null)
          and (${col(s.tasks.dueAt)} at time zone ${TZ})::date <= ${nyDate(now)}::date) as tasks,
      ${unreadCountSql(me, "email")} as email,
      ${unreadCountSql(me, "phone")} as phone,
      (select count(*)::int from ${s.teamMessages}
        where ${col(s.teamMessages.deletedAt)} is null and ${col(s.teamMessages.authorId)} <> ${me}
          and ${col(s.teamMessages.createdAt)} > coalesce((select ${col(s.chatReads.lastReadAt)} from ${s.chatReads} where ${col(s.chatReads.userId)} = ${me}), '-infinity')) as chat,
      (select count(*)::int from ${s.notifications}
        where ${col(s.notifications.userId)} = ${me} and ${col(s.notifications.readAt)} is null and ${col(s.notifications.kind)} <> 'MENTION_CHAT') as notes`);
  const r = res.rows[0];
  return { tasks: Number(r?.tasks ?? 0), inbox: Number(r?.email ?? 0) + Number(r?.phone ?? 0), chat: Number(r?.chat ?? 0) + Number(r?.notes ?? 0) };
}
