import { and, count, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { MobileNav, SideNav } from "@/components/app-nav";
import { CommandPalette } from "@/components/command-palette";
import { requireStaff } from "@/lib/auth/session";
import { schema as s } from "@/lib/db";
import { OUTBOX_WAITING } from "@/lib/queues";
import { nyDate, TZ } from "@/lib/time";
import { aiEnabled } from "@/lib/ai/enabled";
import { unreadForNav } from "@/lib/team/inbox";
import { unreadByChannel } from "@/lib/team/conversations";

export default async function AppLayout({ children }: LayoutProps<"/">) {
  const user = await requireStaff();
  // Badge counts for the nav. Run as the user, so RLS hides what they can't open (e.g. priced drafts from a VA).
  const counts = await user.db(async (tx) => {
    // Tasks badge = mine or unassigned, due today or overdue (undated tasks don't nag).
    const [tasks] = await tx
      .select({ n: count() })
      .from(s.tasks)
      .where(and(isNull(s.tasks.archivedAt), inArray(s.tasks.status, ["OPEN", "IN_PROGRESS"]), or(eq(s.tasks.assignee, user.id), isNull(s.tasks.assignee)), sql`(${s.tasks.dueAt} at time zone ${TZ})::date <= ${nyDate(new Date())}::date`));
    // Messages badge = unread emails + unread texts/calls, the same numbers the Email | Phone switch shows.
    const unread = await unreadByChannel(tx, user.id);
    const inbox = { n: unread.email + unread.phone };
    const [outbox] = await tx.select({ n: count() }).from(s.outboundMessages).where(inArray(s.outboundMessages.status, [...OUTBOX_WAITING]));
    // Team chat badge = new chat messages from others + unread mentions/assignments.
    return { tasks: tasks.n, inbox: inbox.n, outbox: outbox.n, chat: await unreadForNav(tx, user.id) };
  });
  const nav = { isOwner: user.role === "OWNER", ai: aiEnabled(), counts, name: user.fullName ?? user.email, role: user.role === "OWNER" ? "Owner" : "VA" };
  return (
    <div className="flex min-h-svh">
      <SideNav {...nav} />
      <div className="flex min-w-0 flex-1 flex-col">
        <MobileNav {...nav} />
        <main className="mx-auto w-full max-w-7xl flex-1 p-4 pb-24 md:px-8 md:py-7 md:pb-8">{children}</main>
      </div>
      <CommandPalette isOwner={nav.isOwner} ai={nav.ai} />
    </div>
  );
}
