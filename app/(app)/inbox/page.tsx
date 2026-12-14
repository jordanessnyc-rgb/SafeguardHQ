import Link from "next/link";
import { and, count, desc, eq, ilike, inArray, isNotNull, isNull, or, sql, type SQL } from "drizzle-orm";
import { ArrowLeft, ChevronLeft, ChevronRight, FolderInput, ImageOff, MailOpen, MessageSquare, Paperclip, PenLine, Reply, Sparkles, Star, UserRoundX } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { ActionForm, SubmitButton } from "@/components/forms";
import { Textarea } from "@/components/ui/textarea";
import { JobPicker } from "@/components/job-picker";
import { EmptyState } from "@/components/page-header";
import type { MessageBox } from "@/components/review-queue";
import { MessageActions } from "@/components/inbox/message-actions";
import { NewMessageButton } from "@/components/inbox/new-message";
import { Input } from "@/components/ui/input";
import { RevealSensitive } from "@/components/reveal-sensitive";
import { EmailFrame } from "@/components/inbox/email-frame";
import { FileForm } from "@/components/inbox/file-form";
import { InboxKeys } from "@/components/inbox/inbox-keys";
import { requireStaff } from "@/lib/auth/session";
import { stopwatch } from "@/lib/timing";
import { navCounts } from "@/lib/nav-counts";
import { schema as s } from "@/lib/db";
import { TRIAGE_CATEGORIES, type Triage } from "@/lib/ai/classify";
import { fmtDate, label, personName, SERVICE_LABELS, titleCase } from "@/lib/labels";
import { emailDocument, splitQuoted } from "@/lib/mail/render";
import type { EmailMeta, MailAddress } from "@/lib/mail/meta";
import { formatPhone } from "@/lib/phone";
import { inboxReviewWhere, OUTBOX_WAITING, suggestJob } from "@/lib/queues";
import { cn } from "@/lib/utils";
import { amongIds, isStarred, isUnread, loadTagged, markMentionsSeen, setRead, SHOW, showWhere, type Show } from "@/lib/inbox/flags";
import { TagButtons } from "@/components/inbox/tag-buttons";
import { markAllReadAction, markUnreadAction, toggleStarAction } from "./flag-actions";
import { loadMessageSide, tagName } from "@/lib/inbox/side";
import { conversationKeySql, conversationWhere, domainLabel, groupConversations } from "@/lib/inbox/conversations";
import { addMessageNoteAction, addMessageTaskAction, toggleTaskDoneAction } from "./side-actions";
import { reviewActivity } from "../comms/actions";
import { assignmentFor, keySql, teamMembers, type InboxView } from "@/lib/team/inbox";
import { loadContactPanel } from "@/lib/team/contact-panel";
import { listTags, tagParam, tagsForMany, type Tag } from "@/lib/tags";
import { CONV_TABS, filterConversations, listConversations, loadThread, markConversationRead, unreadByChannel, type ConvTab } from "@/lib/team/conversations";
import { ConversationsView, LIST_PAGE } from "./conversations-view";
import { MessagesHeader } from "@/components/inbox/messages-header";
import { CHANNEL_TYPES, channelOf, isChannel, type MsgChannel } from "@/lib/inbox/channel";

export const metadata = { title: "Messages" };

const TZ = "America/New_York";
const AVATAR = ["bg-emerald-700", "bg-sky-700", "bg-amber-600", "bg-fuchsia-700", "bg-teal-700", "bg-rose-700", "bg-indigo-700", "bg-lime-700"];

const nyDay = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: TZ });
/** "2:04 PM" today, "Sep 29" this year, "9/29/25" before — like a mail list. */
function listTime(d: Date, now: Date) {
  if (nyDay(d) === nyDay(now)) return d.toLocaleTimeString("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit" });
  if (nyDay(d).slice(0, 4) === nyDay(now).slice(0, 4)) return d.toLocaleDateString("en-US", { timeZone: TZ, month: "short", day: "numeric" });
  return d.toLocaleDateString("en-US", { timeZone: TZ, month: "numeric", day: "numeric", year: "2-digit" });
}
function fullTime(d: Date, now: Date) {
  const abs = d.toLocaleString("en-US", { timeZone: TZ, weekday: "short", month: "short", day: "numeric", year: nyDay(d).slice(0, 4) === nyDay(now).slice(0, 4) ? undefined : "numeric", hour: "numeric", minute: "2-digit" });
  const mins = Math.round((now.getTime() - d.getTime()) / 60_000);
  const ago = mins < 1 ? "just now" : mins < 60 ? `${mins} min ago` : mins < 24 * 60 ? `${Math.round(mins / 60)} hr ago` : mins < 7 * 24 * 60 ? `${Math.round(mins / 1440)} day${Math.round(mins / 1440) === 1 ? "" : "s"} ago` : null;
  return ago ? `${abs} (${ago})` : abs;
}
const fileSize = (n: number) => (n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 ** 2).toFixed(1)} MB`);
const who = (a: MailAddress) => a.name || a.address || "unknown";

function Avatar({ name, className }: { name: string; className?: string }) {
  const words = name.replace(/[^\p{L} ]/gu, "").split(/\s+/).filter(Boolean);
  // A phone number or bare address has no name to take initials from.
  const initials = words.length ? (words[0][0] + (words.length > 1 ? words[words.length - 1][0] : "")).toUpperCase() : "#";
  const hue = [...name].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % AVATAR.length;
  return (
    <span aria-hidden className={cn("flex shrink-0 items-center justify-center rounded-full font-semibold text-white", AVATAR[hue], className)}>
      {initials}
    </span>
  );
}

/** Plain-text email (no HTML version): links clickable, the quoted thread folded away. */
function EmailText({ text }: { text: string }) {
  const { main, quoted } = splitQuoted(text);
  const linkify = (t: string) =>
    t.split(/(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])/g).map((part, i) =>
      i % 2 ? (
        <a key={i} href={part} target="_blank" rel="noopener noreferrer" className="break-all text-primary underline">
          {part}
        </a>
      ) : (
        part
      ),
    );
  return (
    <div className="text-sm leading-relaxed">
      <div className="whitespace-pre-line">{main ? linkify(main) : <span className="text-muted-foreground">(no text)</span>}</div>
      {quoted && (
        <details className="mt-3">
          <summary className="inline-flex cursor-pointer list-none rounded border bg-muted px-2 text-xs leading-5 text-muted-foreground hover:bg-muted/70" title="Show trimmed content">
            •••
          </summary>
          <div className="mt-2 border-l-2 pl-3 whitespace-pre-line text-muted-foreground">{linkify(quoted)}</div>
        </details>
      )}
    </div>
  );
}

/** SPEC §9.1 review queue, laid out like a mail app: message list on the left, the open message on the right. */
export default async function InboxPage({ searchParams }: PageProps<"/inbox">) {
  const user = await requireStaff();
  const sp = await searchParams;
  const now = new Date();
  // Default: the chat-style conversation view (one per person / company). The classic per-message boxes
  // (To file, Inbox, Sent, Archived) stay for filing and archives.
  const ch = await resolveChannel(user, sp);
  if (sp.box !== "review" && sp.box !== "inbox" && sp.box !== "sent" && sp.box !== "archived") return conversationsPage(user, { sp, now, ch });
  const box: MessageBox = sp.box;
  // Email and Phone & texts are separate mailboxes: every list and count below is for `ch` only.
  const ofChannel = inArray(s.activities.type, [...CHANNEL_TYPES[ch]]);
  const chq = ch === "phone" ? "ch=phone&" : "";
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 100) : "";
  // Unread / Read / Starred are personal (lib/inbox/flags.ts).
  const show: Show = SHOW.find((v) => v === sp.show) ?? "all";
  const search: SQL | undefined = q ? or(ilike(s.activities.subject, `%${q}%`), ilike(s.activities.body, `%${q}%`), ilike(s.activities.fromAddress, `%${q}%`), ilike(s.activities.toAddress, `%${q}%`)) : undefined;
  const notTrashed = eq(s.activities.trashed, false);
  const boxWhere: Record<MessageBox, SQL | undefined> = {
    review: inboxReviewWhere,
    inbox: and(inArray(s.activities.type, ["EMAIL_IN", "SMS"]), eq(s.activities.direction, "INBOUND"), isNull(s.activities.archivedAt)),
    sent: and(inArray(s.activities.type, ["EMAIL_OUT", "SMS"]), eq(s.activities.direction, "OUTBOUND"), isNull(s.activities.archivedAt)),
    archived: and(inArray(s.activities.type, ["EMAIL_IN", "EMAIL_OUT", "SMS"]), isNotNull(s.activities.archivedAt), notTrashed),
    outbox: undefined,
    conversations: undefined,
  };
  const tagged = await user.db((tx) => loadTagged(tx, user.id));
  const where = and(boxWhere[box], ofChannel, search, showWhere(show, user.id, tagged));
  // Every box lists one row per conversation (person / company / number). In To file, the row is the
  // newest waiting message and filing can take the rest from that sender with it.
  const grouped = true;
  const conv = grouped
    ? await user.db(async (tx) =>
        groupConversations(
          await tx.select({ id: s.activities.id, key: conversationKeySql, unread: isUnread(user.id) }).from(s.activities).where(where).orderBy(desc(s.activities.occurredAt)).limit(3000),
          100,
        ),
      )
    : null;
  const convOf = new Map((conv?.heads ?? []).map((h) => [h.id, h]));
  const { items, jobs, total, toFile, otherToFile, toApprove, lines, templates, defaultFromEmail, unreadCount, mentionCount, channelUnread } = await user.db(async (tx) => ({
    channelUnread: await unreadByChannel(tx, user.id),
    unreadCount: (await tx.select({ n: count() }).from(s.activities).where(and(boxWhere[box], ofChannel, search, isUnread(user.id))))[0].n,
    mentionCount: (await tx.select({ n: count() }).from(s.activities).where(and(boxWhere[box], ofChannel, search, amongIds(tagged.unseen))))[0].n,
    items: await tx
      .select({
        id: s.activities.id,
        type: s.activities.type,
        subject: s.activities.subject,
        snippet: sql<string | null>`left(${s.activities.body}, 240)`,
        fromAddress: s.activities.fromAddress,
        toAddress: s.activities.toAddress,
        fromName: sql<string | null>`${s.activities.raw}->'email'->'from'->>'name'`,
        occurredAt: s.activities.occurredAt,
        triageStatus: s.activities.triageStatus,
        sensitive: s.activities.sensitive,
        attachmentCount: sql<number>`coalesce(jsonb_array_length(${s.activities.attachments}), 0)`.mapWith(Number),
        hasGuess: sql<boolean>`${s.activities.aiClassification} ? 'category'`,
        direction: s.activities.direction,
        unread: isUnread(user.id),
        starred: isStarred(user.id),
        tagged: amongIds(tagged.unseen),
        convKey: conversationKeySql,
        contact: { id: s.contacts.id, firstName: s.contacts.firstName, lastName: s.contacts.lastName },
      })
      .from(s.activities)
      .leftJoin(s.contacts, eq(s.contacts.id, s.activities.contactId))
      .where(conv ? (conv.heads.length ? inArray(s.activities.id, conv.heads.map((h) => h.id)) : sql`false`) : where)
      .orderBy(desc(s.activities.occurredAt))
      .limit(100),
    total: conv ? conv.total : (await tx.select({ n: count() }).from(s.activities).where(where))[0].n,
    toFile: (await tx.select({ n: count() }).from(s.activities).where(and(inboxReviewWhere, ofChannel)))[0].n,
    // To file on the other side, so an empty list here can point at it.
    otherToFile: box === "review" ? (await tx.select({ n: count() }).from(s.activities).where(and(inboxReviewWhere, inArray(s.activities.type, [...CHANNEL_TYPES[ch === "phone" ? "email" : "phone"]]))))[0].n : 0,
    lines: await tx.select({ id: s.phoneLines.id, label: s.phoneLines.label, lineKey: s.phoneLines.lineKey }).from(s.phoneLines),
    templates: await tx.select({ key: s.messageTemplates.key, name: s.messageTemplates.name, channel: s.messageTemplates.channel }).from(s.messageTemplates).where(eq(s.messageTemplates.active, true)),
    defaultFromEmail: (await tx.select({ v: s.settings.defaultFromEmail }).from(s.settings))[0]?.v ?? "sales@ess-nyc.com",
    toApprove: (await tx.select({ n: count() }).from(s.outboundMessages).where(and(inArray(s.outboundMessages.status, [...OUTBOX_WAITING]), eq(s.outboundMessages.channel, OUT_CHANNEL[ch]))))[0].n,
    jobs: await tx
      .select({ id: s.jobs.id, jobNumber: s.jobs.jobNumber, address: s.properties.addressLine })
      .from(s.jobs)
      .leftJoin(s.properties, eq(s.properties.id, s.jobs.propertyId))
      .where(and(isNull(s.jobs.archivedAt), sql`${s.jobs.stage} not in ('CLOSED','LOST','NEXT_CYCLE_SCHEDULED')`))
      .orderBy(desc(s.jobs.createdAt))
      .limit(500),
  }));

  const BOX_TEXT: Record<MessageBox, { description: string; empty: string; listLabel: string }> = {
    review: { description: `${ch === "phone" ? "Texts" : "Emails"} that still need a person, grouped by sender: file them under a category and a job, one by one or all from that sender at once.`, empty: `All caught up — no ${ch === "phone" ? "texts" : "emails"} to file.`, listLabel: "to file" },
    inbox: ch === "phone"
      ? { description: "Every text that has come in to your phone lines. Reply, archive or delete from here.", empty: "No texts in the inbox.", listLabel: "in the inbox" }
      : { description: "Every email that has come in. Reply, forward, archive or delete from here; your Titan mailbox follows.", empty: "No emails in the inbox.", listLabel: "in the inbox" },
    sent: ch === "phone"
      ? { description: "Texts sent from the CRM.", empty: "No texts sent yet.", listLabel: "sent" }
      : { description: "Emails sent from the CRM, plus copies of mail sent from Titan.", empty: "No emails sent yet.", listLabel: "sent" },
    archived: ch === "phone"
      ? { description: "Archived texts. Put one back in the inbox if you need it again.", empty: "No archived texts.", listLabel: "archived" }
      : { description: "Archived mail. Put one back in the inbox if you need it again.", empty: "No archived mail.", listLabel: "archived" },
    outbox: { description: "", empty: "", listLabel: "" },
    conversations: { description: "", empty: "", listLabel: "" },
  };
  const composeProps = { lines: lines.map((l) => ({ id: l.id, label: l.label })), templates, defaultFromEmail, isOwner: user.role === "OWNER" };
  const header = (
    <MessagesHeader
      channel={ch}
      active={box}
      description={BOX_TEXT[box].description}
      stats={[
        { label: "Unread", value: channelUnread[ch], href: `/inbox?${chq}tab=unread`, icon: MailOpen, hot: true },
        { label: "To file", value: toFile, href: `/inbox?${chq}box=review`, icon: FolderInput },
        { label: "To approve", value: toApprove, href: `/outbox${ch === "phone" ? "?ch=phone" : ""}`, icon: PenLine },
      ]}
      action={<NewMessageButton {...composeProps} {...NEW_MESSAGE[ch]} className={NEW_BUTTON} />}
      toFile={toFile}
      toApprove={toApprove}
      channelUnread={channelUnread}
      channelHref={(c) => `/inbox?${c === "phone" ? "ch=phone&" : ""}box=${box}`}
    />
  );
  const searchForm = (
    <form className="flex gap-1 border-b border-border/70 p-2.5" role="search">
      {ch === "phone" && <input type="hidden" name="ch" value="phone" />}
      <input type="hidden" name="box" value={box} />
      {show !== "all" && <input type="hidden" name="show" value={show} />}
      <Input name="q" type="search" defaultValue={q} placeholder="Search sender, subject or text" aria-label="Search messages" className="h-8" />
    </form>
  );
  const showHref = (v: Show) => `/inbox?${new URLSearchParams({ ...(ch === "phone" ? { ch } : {}), box, ...(v === "all" ? {} : { show: v }), ...(q ? { q } : {}) })}`.replace(/\?$/, "");
  const showTabs = (
    <nav aria-label="Show" className="flex min-w-0 flex-wrap gap-1 border-b border-border/70 px-2.5 py-2">
      {([["all", "All"], ["unread", "Unread"], ["read", "Read"], ["starred", "Starred"], ["unknown", "Not in CRM"], ["mentions", "@ Mentions"]] as const).map(([v, label]) => (
        <Link key={v} href={showHref(v)} aria-current={show === v ? "page" : undefined} className={cn("chip h-7 shrink-0 gap-1 px-2.5 text-xs whitespace-nowrap", show === v && "chip-on")}>
          {v === "starred" && <Star className="size-3" />}
          {label}
          {v === "unread" && unreadCount > 0 && <span className="rounded-full bg-primary px-1.5 text-[10px] leading-4 font-semibold text-primary-foreground tabular-nums">{unreadCount > 999 ? "999+" : unreadCount}</span>}
          {v === "mentions" && mentionCount > 0 && <span className="rounded-full bg-amber-500 px-1.5 text-[10px] leading-4 font-semibold text-white tabular-nums">{mentionCount}</span>}
        </Link>
      ))}
    </nav>
  );
  const SHOW_EMPTY: Record<Show, string> = { all: BOX_TEXT[box].empty, unread: "No unread messages.", read: "Nothing read here yet.", starred: "Star a message to keep it here.", unknown: "Everyone here is already in the CRM.", mentions: "Nobody has tagged you in a note here." };
  if (items.length === 0)
    return (
      <>
        {header}
        <div className="panel overflow-hidden">
          {searchForm}
          {showTabs}
          <EmptyState>
            {q ? `Nothing matches "${q}".` : SHOW_EMPTY[show]}
            {otherToFile > 0 && !q && show === "all" && (
              <Link href={`/inbox?${ch === "phone" ? "" : "ch=phone&"}box=review`} className="mt-2 block font-medium text-primary hover:underline">
                {otherToFile} {ch === "phone" ? (otherToFile === 1 ? "email" : "emails") : otherToFile === 1 ? "text" : "texts"} to file →
              </Link>
            )}
          </EmptyState>
        </div>
      </>
    );

  // An explicit ?id= opens that message (and, on a phone, shows only the message); otherwise the newest.
  // `at` is its place in the list: once it's filed and gone, the message that moved up into that
  // place opens instead, so filing works through the list like archiving in a mail app.
  const requested = typeof sp.id === "string" ? sp.id : null;
  const at = Number(typeof sp.at === "string" ? sp.at : 0) || 0;
  let found = requested ? items.findIndex((i) => i.id === requested) : 0;
  // An older message in a conversation: highlight its conversation in the list and open that message.
  let openId: string | null = null;
  if (requested && found < 0 && grouped && /^[0-9a-f-]{36}$/i.test(requested)) {
    const [r] = await user.db((tx) => tx.select({ key: conversationKeySql }).from(s.activities).where(eq(s.activities.id, requested)));
    const head = r ? items.findIndex((i) => i.convKey === r.key) : -1;
    if (head >= 0) {
      found = head;
      openId = requested;
    }
  }
  const index = found >= 0 ? found : Math.min(Math.max(0, at), items.length - 1);
  const rowName = (m: (typeof items)[number]) => {
    const other = m.direction === "OUTBOUND" ? (m.toAddress ?? "").split(",")[0].trim() || null : m.fromAddress;
    const contactName = m.contact?.id && (m.contact.firstName || m.contact.lastName) ? personName(m.contact) : null;
    return contactName ?? (m.type === "SMS" || m.direction === "OUTBOUND" ? null : m.fromName) ?? domainLabel(m.convKey) ?? (other?.startsWith("+") ? formatPhone(other) : other) ?? "Unknown";
  };
  const explicit = Boolean(requested);
  const current = items[index];
  const base = `/inbox?${chq}box=${box}&${show === "all" ? "" : `show=${show}&`}${q ? `q=${encodeURIComponent(q)}&` : ""}`;
  const href = (i: number) => `${base}id=${items[i].id}&at=${i}`;
  const afterGone = items[index + 1] ? href(index + 1) : items[index - 1] ? href(index - 1) : base.replace(/[?&]$/, "");
  const prev = items[index - 1] ? href(index - 1) : null;
  const next = items[index + 1] ? href(index + 1) : null;

  const [open] = await user.db((tx) =>
    tx
      .select({
        a: s.activities,
        contact: { id: s.contacts.id, firstName: s.contacts.firstName, lastName: s.contacts.lastName },
        jobNumber: s.jobs.jobNumber,
        flags: { unread: isUnread(user.id), starred: isStarred(user.id), tagged: amongIds(tagged.unseen) },
      })
      .from(s.activities)
      .leftJoin(s.contacts, eq(s.contacts.id, s.activities.contactId))
      .leftJoin(s.jobs, eq(s.jobs.id, s.activities.jobId))
      .where(eq(s.activities.id, openId ?? current.id)),
  );
  const { a, contact, jobNumber, flags } = open;
  // The whole conversation with this person / company, newest first (Inbox, Sent, Archived).
  const conversation = grouped
    ? await user.db((tx) =>
        tx
          .select({ id: s.activities.id, type: s.activities.type, direction: s.activities.direction, subject: s.activities.subject, snippet: sql<string | null>`left(${s.activities.body}, 160)`, occurredAt: s.activities.occurredAt, sensitive: s.activities.sensitive, unread: isUnread(user.id), archivedAt: s.activities.archivedAt })
          .from(s.activities)
          .where(and(conversationWhere(current.convKey), inArray(s.activities.type, ["EMAIL_IN", "EMAIL_OUT", "SMS"]), notTrashed))
          .orderBy(desc(s.activities.occurredAt))
          .limit(50),
      )
    : [];
  // Clicking a conversation open marks it read for you (only you); the one shown by default is not.
  if (explicit) {
    const unreadIds = [...new Set([...(flags.unread ? [a.id] : []), ...conversation.filter((m) => m.unread).map((m) => m.id)])];
    if (unreadIds.length) await user.db((tx) => setRead(tx, user.id, unreadIds, true));
    if (flags.tagged) await user.db((tx) => markMentionsSeen(tx, user.id, [a.id]));
  }
  // To file: how many more from the same person / company are waiting (AIRnyc ones are never filed in bulk).
  const waitingMore = box === "review" && !(a.sensitive || a.airnycCaseId) && !current.convKey.startsWith("m:") ? Math.max(0, (convOf.get(current.id)?.count ?? 1) - 1) : 0;
  const convName = rowName(current);
  const side = await user.db((tx) => loadMessageSide(tx, { id: a.id, contactId: a.contactId, jobId: a.jobId }));
  const sealed = a.sensitive || Boolean(a.airnycCaseId);
  const documents = a.jobId
    ? await user.db((tx) => tx.select({ id: s.documents.id, title: s.documents.title, containsPricing: s.documents.containsPricing }).from(s.documents).where(and(eq(s.documents.jobId, a.jobId!), isNull(s.documents.archivedAt), isNotNull(s.documents.storagePath))))
    : [];
  const meta = ((a.raw as { email?: EmailMeta } | null)?.email ?? null) as EmailMeta | null;
  const sms = a.type === "SMS";
  const contactName = contact?.id && (contact.firstName || contact.lastName) ? personName(contact) : null;
  const fromLabel = (sms ? contactName : (meta?.from?.name ?? contactName)) ?? (a.fromAddress?.startsWith("+") ? formatPhone(a.fromAddress) : a.fromAddress) ?? "Unknown sender";
  const fromAddr = sms ? (a.fromAddress ? formatPhone(a.fromAddress) : null) : (meta?.from?.address ?? a.fromAddress);
  // Pictures load automatically from people already in the CRM; from anyone else, on request.
  const images = sp.images === "1" || Boolean(contact?.id);
  const email = !sms && !a.sensitive && a.bodyHtml ? emailDocument(a.bodyHtml, { images }) : null;
  const attachments = (a.attachments ?? []).map((att, i) => ({ ...att, i })).filter((att) => !att.ownerOnly || user.role === "OWNER");
  const ai = a.aiClassification as (Partial<Triage> & { error?: string; blocked?: string }) | null;
  const guess = ai && !ai.blocked && !ai.error && ai.category ? ai : null;
  const job = a.jobId ? jobs.find((j) => j.id === a.jobId) : suggestJob(guess?.job_match_hints, jobs);
  const review = reviewActivity.bind(null, a.id);
  const recipients = meta ? [...meta.to.map((r) => who(r)), ...meta.cc.map((r) => `${who(r)} (cc)`)] : a.toAddress ? [a.toAddress] : [];
  const [contactRow] = contact?.id ? await user.db((tx) => tx.select({ phones: s.contacts.phones, emails: s.contacts.emails }).from(s.contacts).where(eq(s.contacts.id, contact.id!))) : [];
  const contactPhones = contactRow?.phones ?? [];
  const contactEmails = contactRow?.emails ?? [];
  const inbound = a.direction === "INBOUND";
  const counterpart = sms ? (inbound ? a.fromAddress : a.toAddress) : (inbound ? (meta?.from?.address ?? a.fromAddress) : a.toAddress?.split(",")[0]?.trim());
  const quoted = (a.body ?? "").split("\n").map((l) => `> ${l}`).join("\n");
  const re = (sub: string | null, prefix: string) => (sub && new RegExp(`^${prefix}:`, "i").test(sub.trim()) ? sub : `${prefix}: ${sub ?? ""}`.trim());
  const replyInitial = sms
    ? { channel: "SMS" as const, to: counterpart ?? "", fromLineId: lines.find((l) => l.lineKey === a.channelLine)?.id, body: "" }
    : { channel: "EMAIL" as const, to: counterpart ?? "", subject: re(a.subject, "Re"), inReplyTo: a.externalId, body: a.sensitive ? "" : `\n\nOn ${fmtDate(a.occurredAt, true)}, ${fromLabel} wrote:\n${quoted}` };
  const forwardInitial = sms || a.sensitive
    ? null
    : { channel: "EMAIL" as const, to: "", subject: re(a.subject, "Fwd"), body: `\n\n---------- Forwarded message ----------\nFrom: ${fromLabel}${fromAddr ? ` <${fromAddr}>` : ""}\nDate: ${fmtDate(a.occurredAt, true)}\nSubject: ${a.subject ?? ""}\nTo: ${recipients.join(", ")}\n\n${a.body ?? ""}` };
  // Texts read as a conversation: everything exchanged with this number, newest at the bottom.
  const thread = sms && counterpart
    ? (
        await user.db((tx) =>
          tx
            .select({ id: s.activities.id, direction: s.activities.direction, body: s.activities.body, occurredAt: s.activities.occurredAt, sensitive: s.activities.sensitive, channelLine: s.activities.channelLine })
            .from(s.activities)
            .where(and(eq(s.activities.type, "SMS"), or(eq(s.activities.fromAddress, counterpart), eq(s.activities.toAddress, counterpart))))
            .orderBy(desc(s.activities.occurredAt))
            .limit(40),
        )
      ).reverse()
    : [];
  const callNumber = counterpart?.startsWith("+") ? counterpart : null;

  return (
    <>
      {header}
      <div className="panel grid overflow-hidden lg:grid-cols-[22rem_minmax(0,1fr)]">
        {/* ---------- message list ---------- */}
        <nav aria-label="Messages to file" className={cn("min-w-0 border-r border-border/70 bg-muted/20 lg:block", explicit && "hidden")}>
          {searchForm}
          {showTabs}
          <div className="flex items-center justify-between gap-2 border-b border-border/70 px-3 py-2 text-xs text-muted-foreground">
            <span>{total > items.length ? `Newest ${items.length} of ${total}` : `${total} ${show === "all" ? BOX_TEXT[box].listLabel : show}`}</span>
            {items.some((m) => m.unread && m.id !== current.id) && (
              <form action={markAllReadAction}>
                {items.filter((m) => m.unread).map((m) => <input key={m.id} type="hidden" name="id" value={m.id} />)}
                <button type="submit" className="font-medium text-primary hover:underline">Mark all as read</button>
              </form>
            )}
            <span className="hidden lg:inline">
              <kbd className="rounded border bg-muted px-1 font-mono">J</kbd> <kbd className="rounded border bg-muted px-1 font-mono">K</kbd> to move
            </span>
          </div>
          <ul className="divide-y divide-border/60 lg:max-h-[calc(100dvh-12rem)] lg:overflow-y-auto">
            {items.map((m, i) => {
              const name = rowName(m);
              const head = convOf.get(m.id);
              const active = m.id === current.id;
              const unreadN = active ? 0 : (head?.unread ?? (m.unread ? 1 : 0));
              const unread = unreadN > 0;
              return (
                <li key={m.id}>
                  <Link
                    href={href(i)}
                    scroll={false}
                    data-inbox-item
                    aria-current={active ? "true" : undefined}
                    className={cn("flex gap-3 px-3 py-3 transition-colors hover:bg-card", active && "bg-card hover:bg-card lg:shadow-[inset_3px_0_0_var(--color-primary)]")}
                  >
                    <Avatar name={name} className="mt-0.5 size-8 text-xs" />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline gap-2">
                        {unread && <span className="size-2 shrink-0 self-center rounded-full bg-primary" aria-label="Unread" />}
                        <span className={cn("truncate text-sm", unread ? "font-bold" : "font-semibold")}>{name}</span>
                        {head && head.count > 1 && <span className="shrink-0 text-xs text-muted-foreground tabular-nums" title={`${head.count} messages in this conversation`}>{head.count}</span>}
                        {m.tagged && !active && <span className="shrink-0 self-center rounded bg-amber-100 px-1 text-[10px] font-semibold text-amber-800 dark:bg-amber-950 dark:text-amber-300" aria-label="You were tagged">@</span>}
                        {m.starred && <Star className="size-3.5 shrink-0 self-center fill-amber-400 text-amber-500" aria-label="Starred" />}
                        <span className={cn("ml-auto shrink-0 text-xs tabular-nums", unread ? "font-semibold text-primary" : "text-muted-foreground")}>{listTime(m.occurredAt, now)}</span>
                        {unreadN > 1 && <span className="shrink-0 self-center rounded bg-primary px-1.5 text-[10px] leading-4 font-semibold text-primary-foreground tabular-nums" aria-label={`${unreadN} unread`}>{unreadN}</span>}
                      </span>
                      <span className="flex items-center gap-1 text-sm">
                        {m.type === "SMS" && <MessageSquare className="size-3.5 shrink-0 text-muted-foreground" aria-label="Text message" />}
                        <span className={cn("truncate", unread && "font-semibold")}>{m.sensitive ? "AIRnyc — protected" : m.type === "SMS" ? "Text message" : m.subject || "(no subject)"}</span>
                        {m.attachmentCount > 0 && <Paperclip className="size-3.5 shrink-0 text-muted-foreground" aria-label="Has attachments" />}
                      </span>
                      <span className="line-clamp-2 text-xs text-muted-foreground">{m.sensitive ? "Open to reveal (logged)." : splitQuoted(m.snippet ?? "").main.replace(/\s+/g, " ").trim() || "(no text)"}</span>
                      {(m.hasGuess || m.triageStatus === "BLOCKED") && (
                        <span className="mt-1 flex gap-1">
                          {m.hasGuess && <Badge variant="secondary" className="h-4 px-1.5 text-[10px]">Suggestion ready</Badge>}
                          {m.triageStatus === "BLOCKED" && <Badge variant="outline" className="h-4 px-1.5 text-[10px]">AIRnyc</Badge>}
                        </span>
                      )}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>

        {/* ---------- open message ---------- */}
        <article aria-label="Open message" className={cn("min-w-0 lg:block", !explicit && "hidden")}>
          <div className="flex items-center gap-1 border-b border-border/70 px-3 py-1.5">
            <Link href={base.replace(/[?&]$/, "")} className={cn(buttonVariants({ size: "sm", variant: "ghost" }), "lg:hidden")}>
              <ArrowLeft /> All messages
            </Link>
            <form action={toggleStarAction.bind(null, a.id)}>
              <button type="submit" aria-label={flags.starred ? "Unstar" : "Star"} title={flags.starred ? "Unstar" : "Star"} className={buttonVariants({ size: "icon-sm", variant: "ghost" })}>
                <Star className={cn(flags.starred && "fill-amber-400 text-amber-500")} />
              </button>
            </form>
            {a.direction === "INBOUND" && (
              <form action={markUnreadAction.bind(null, a.id, base.replace(/[?&]$/, ""))}>
                <button type="submit" title="Mark as unread" className={cn(buttonVariants({ size: "sm", variant: "ghost" }), "text-xs")}>
                  <MailOpen /> Mark unread
                </button>
              </form>
            )}
            <span className="ml-auto text-xs text-muted-foreground tabular-nums">
              {index + 1} of {items.length}
            </span>
            {prev ? (
              <Link href={prev} scroll={false} className={buttonVariants({ size: "icon-sm", variant: "ghost" })} aria-label="Newer message (K)">
                <ChevronLeft />
              </Link>
            ) : (
              <span className={cn(buttonVariants({ size: "icon-sm", variant: "ghost" }), "opacity-40")} aria-hidden>
                <ChevronLeft />
              </span>
            )}
            {next ? (
              <Link href={next} scroll={false} className={buttonVariants({ size: "icon-sm", variant: "ghost" })} aria-label="Older message (J)">
                <ChevronRight />
              </Link>
            ) : (
              <span className={cn(buttonVariants({ size: "icon-sm", variant: "ghost" }), "opacity-40")} aria-hidden>
                <ChevronRight />
              </span>
            )}
          </div>

          <div className="space-y-4 p-4 sm:p-6">
            {conversation.length > 1 && !sms && (
              <details open className="group rounded-lg border border-border/70 bg-muted/20">
                <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-sm font-medium select-none [&::-webkit-details-marker]:hidden">
                  <ChevronRight className="size-4 text-muted-foreground transition-transform group-open:rotate-90" aria-hidden />
                  Conversation <span className="font-normal text-muted-foreground">· {conversation.length >= 50 ? "50+" : conversation.length} messages</span>
                </summary>
                <ul className="max-h-60 divide-y divide-border/60 overflow-y-auto border-t border-border/70">
                  {conversation.map((m) => (
                    <li key={m.id}>
                      <Link
                        href={`${base}id=${m.id}&at=${index}`}
                        scroll={false}
                        aria-current={m.id === a.id ? "true" : undefined}
                        className={cn("flex items-baseline gap-2 px-3 py-1.5 text-sm hover:bg-card", m.id === a.id && "bg-card font-medium shadow-[inset_3px_0_0_var(--color-primary)]")}
                      >
                        <span className={cn("w-12 shrink-0 text-xs", m.direction === "OUTBOUND" ? "text-primary" : "text-muted-foreground")}>{m.direction === "OUTBOUND" ? "Sent" : "In"}</span>
                        <span className={cn("min-w-0 flex-1 truncate", m.unread && m.id !== a.id && "font-semibold")}>
                          {m.sensitive ? "AIRnyc — protected" : m.type === "SMS" ? `Text: ${(m.snippet ?? "").replace(/\s+/g, " ")}` : m.subject || "(no subject)"}
                          {m.archivedAt && box !== "archived" && <span className="text-xs font-normal text-muted-foreground"> · archived</span>}
                        </span>
                        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{fmtDate(m.occurredAt, true)}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </details>
            )}
            <div className="flex flex-wrap items-start gap-2">
              <h2 className="min-w-0 flex-1 text-xl font-semibold break-words">{a.sensitive ? "AIRnyc — protected" : sms ? "Text message" : a.subject || "(no subject)"}</h2>
              <div className="flex flex-wrap gap-1">
                {a.triageStatus === "BLOCKED" && <Badge variant="outline">AIRnyc · AI not allowed</Badge>}
                {a.triageStatus === "NEEDS_REVIEW" && <Badge variant="destructive">AI wasn&apos;t sure</Badge>}
                {jobNumber && (
                  <Link href={`/jobs/${a.jobId}`}>
                    <Badge variant="secondary" className="font-mono">{jobNumber}</Badge>
                  </Link>
                )}
              </div>
            </div>

            <div className="flex items-start gap-3">
              <Avatar name={fromLabel} className="size-10 text-sm" />
              <div className="min-w-0 flex-1 text-sm">
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <span className="font-semibold">{fromLabel}</span>
                  {fromAddr && fromAddr !== fromLabel && <span className="text-xs text-muted-foreground">&lt;{fromAddr}&gt;</span>}
                  {contact?.id ? (
                    <Link href={`/contacts/${contact.id}`} className="text-xs text-primary hover:underline">
                      View contact
                    </Link>
                  ) : (
                    <span className="text-xs text-muted-foreground">· not in contacts</span>
                  )}
                </div>
                <time dateTime={a.occurredAt.toISOString()} className="block text-xs text-muted-foreground sm:hidden">
                  {fullTime(a.occurredAt, now)}
                </time>
                {recipients.length > 0 && (
                  <div className="truncate text-xs text-muted-foreground" title={recipients.join(", ")}>
                    to {recipients.join(", ")}
                  </div>
                )}
              </div>
              <time dateTime={a.occurredAt.toISOString()} className="hidden shrink-0 text-right text-xs text-muted-foreground sm:block">
                {fullTime(a.occurredAt, now)}
              </time>
            </div>

            {email && email.blockedImages > 0 && (
              <div className="flex flex-wrap items-center gap-2 rounded-md border bg-muted/50 px-3 py-2 text-xs">
                <ImageOff className="size-4 text-muted-foreground" aria-hidden />
                <span className="text-muted-foreground">Pictures are hidden because this sender isn&apos;t in your contacts (they can be used to track that you opened it).</span>
                <Link href={`${href(index)}&images=1`} scroll={false} className="font-medium text-primary hover:underline">
                  Show pictures
                </Link>
              </div>
            )}

            <div className={cn(!sms && "sm:pl-[3.25rem]")}>
              {a.sensitive ? (
                <RevealSensitive activityId={a.id} />
              ) : sms ? (
                <ol aria-label="Conversation" className="space-y-2">
                  {(thread.length ? thread : [{ id: a.id, direction: a.direction, body: a.body, occurredAt: a.occurredAt, sensitive: false, channelLine: a.channelLine }]).map((m) => {
                    const mine = m.direction === "OUTBOUND";
                    return (
                      <li key={m.id} className={cn("flex flex-col", mine ? "items-end" : "items-start")}>
                        <div className={cn("max-w-prose rounded-2xl px-4 py-2.5 text-sm whitespace-pre-line", mine ? "rounded-tr-sm bg-primary text-primary-foreground" : "rounded-tl-sm bg-muted", m.id === a.id && "ring-2 ring-primary/40 ring-offset-2")}>
                          {m.sensitive ? "(sealed — open the AIRnyc case to read)" : m.body || "(no text)"}
                        </div>
                        <time dateTime={m.occurredAt.toISOString()} className="mt-0.5 px-1 text-[11px] text-muted-foreground">
                          {fmtDate(m.occurredAt, true)}
                          {mine && m.channelLine ? ` · from ${lines.find((l) => l.lineKey === m.channelLine)?.label ?? m.channelLine}` : ""}
                        </time>
                      </li>
                    );
                  })}
                </ol>
              ) : email ? (
                <EmailFrame key={`${a.id}:${images}`} doc={email.doc} title={`Email: ${a.subject ?? "no subject"}`} />
              ) : (
                <EmailText text={a.body ?? ""} />
              )}
            </div>

            {attachments.length > 0 && (
              <div className="space-y-1.5 sm:pl-[3.25rem]">
                <div className="text-xs font-medium text-muted-foreground">
                  {attachments.length} attachment{attachments.length > 1 ? "s" : ""}
                </div>
                <div className="flex flex-wrap gap-2">
                  {attachments.map((att) => (
                    <a
                      key={att.i}
                      href={att.documentId ? `/api/documents/${att.documentId}` : `/api/activities/${a.id}/attachments/${att.i}`}
                      target="_blank"
                      rel="noreferrer"
                      className="flex max-w-64 items-center gap-2 rounded-lg border px-3 py-2 text-xs hover:bg-muted"
                    >
                      <Paperclip className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                      <span className="min-w-0">
                        <span className="block truncate font-medium">{att.filename}</span>
                        <span className="text-muted-foreground">{fileSize(att.size)}</span>
                      </span>
                    </a>
                  ))}
                </div>
              </div>
            )}

            {ai?.error && <p className="text-xs text-destructive">AI error: {ai.error}</p>}

            {box !== "review" && (
              <MessageActions
                activityId={a.id}
                nextHref={afterGone}
                archived={Boolean(a.archivedAt)}
                reply={replyInitial}
                forward={forwardInitial}
                call={callNumber}
                compose={{ ...composeProps, phones: contactPhones, emails: contactEmails, context: { contactId: contact?.id ?? undefined, jobId: a.jobId ?? undefined, airnycCaseId: a.airnycCaseId ?? undefined }, documents: documents.map((d) => ({ ...d, title: d.title ?? "document" })) }}
              />
            )}
            {box === "review" && (
            <section aria-label="File this message" className="space-y-3 rounded-lg border bg-sidebar/60 p-3">
              {waitingMore > 0 && (
                <div className="flex flex-wrap items-center gap-2 rounded-md border border-dashed bg-background px-3 py-2 text-sm">
                  <span className="text-muted-foreground">
                    Not client work? File all <b className="text-foreground">{waitingMore + 1}</b> from {convName} as
                  </span>
                  {(["VENDOR", "SPAM", "OTHER"] as const).map((c) => (
                    <FileForm key={c} action={review}>
                      <input type="hidden" name="category" value={c} />
                      <input type="hidden" name="sameSender" value="on" />
                      <SubmitButton size="xs" variant="outline">{titleCase(c)}</SubmitButton>
                    </FileForm>
                  ))}
                </div>
              )}
              {guess && (
                <FileForm action={review} className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-primary/25 bg-background p-3">
                  <input type="hidden" name="category" value={guess.category} />
                  {job && <input type="hidden" name="jobId" value={job.id} />}
                  <Sparkles className="size-4 shrink-0 text-primary" aria-hidden />
                  <div className="min-w-0 flex-1 text-sm">
                    <div>
                      <span className="font-semibold text-primary">Suggested: {titleCase(guess.category!)}</span>
                      {job && (
                        <span>
                          {" "}
                          · file under <span className="font-mono text-xs">{job.jobNumber}</span>
                          {job.address ? ` (${job.address})` : ""}
                        </span>
                      )}
                      <span className="text-xs text-muted-foreground"> · {Math.round((guess.confidence ?? 0) * 100)}% sure</span>
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {guess.service_code && `${label(SERVICE_LABELS, guess.service_code)} · `}
                      {guess.urgency && guess.urgency !== "NORMAL" && `${guess.urgency.toLowerCase()} · `}
                      {guess.summary}
                    </div>
                  </div>
                  {waitingMore > 0 && (
                    <label className="flex basis-full items-center gap-2 text-xs text-muted-foreground">
                      <input type="checkbox" name="sameSender" defaultChecked className="size-3.5 accent-primary" />
                      Also file the other {waitingMore} waiting from {convName} the same way
                    </label>
                  )}
                  <span data-accept>
                    <SubmitButton size="sm">Accept (A)</SubmitButton>
                  </span>
                </FileForm>
              )}
              <FileForm action={review} className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-medium text-muted-foreground">{guess ? "Or file it yourself:" : "File it:"}</span>
                <NativeSelect name="category" defaultValue={a.triageCategory ?? guess?.category ?? ""} className="w-44" aria-label="Category">
                  <option value="">— category —</option>
                  {TRIAGE_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {titleCase(c)}
                    </option>
                  ))}
                </NativeSelect>
                <JobPicker jobs={jobs} defaultJobId={a.jobId} className="w-full sm:w-72" />
                {waitingMore > 0 && (
                    <label className="flex basis-full items-center gap-2 text-xs text-muted-foreground">
                      <input type="checkbox" name="sameSender" defaultChecked className="size-3.5 accent-primary" />
                      Also file the other {waitingMore} waiting from {convName} the same way
                    </label>
                  )}
                <SubmitButton size="sm" variant={guess ? "outline" : "default"}>
                  File
                </SubmitButton>
              </FileForm>
              <p className="text-xs text-muted-foreground">
                Filing takes it out of this list and opens the next message. Nothing is sent to the sender. Shortcuts: <kbd className="rounded border bg-muted px-1 font-mono">/</kbd> find a job
                {guess && (
                  <>
                    , <kbd className="rounded border bg-muted px-1 font-mono">A</kbd> accept
                  </>
                )}
                .
              </p>
            </section>
            )}

            {/* ---------- internal notes & tasks (team only) ---------- */}
            <details open={flags.tagged || undefined} className="group rounded-lg border border-border/70 bg-muted/30">
              <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-sm font-medium select-none [&::-webkit-details-marker]:hidden">
                <ChevronRight className="size-4 text-muted-foreground transition-transform group-open:rotate-90" aria-hidden />
                Notes &amp; tasks
                <span className="font-normal text-muted-foreground">
                  · {side.notes.length} {side.notes.length === 1 ? "note" : "notes"} · {side.tasks.filter((t) => t.status !== "DONE").length} open {side.tasks.filter((t) => t.status !== "DONE").length === 1 ? "task" : "tasks"}
                </span>
                {flags.tagged && <span className="rounded bg-amber-100 px-1.5 text-[11px] font-semibold text-amber-800 dark:bg-amber-950 dark:text-amber-300">you were tagged</span>}
                <span className="ml-auto text-xs font-normal text-muted-foreground group-open:hidden">Show</span>
                <span className="ml-auto hidden text-xs font-normal text-muted-foreground group-open:inline">Minimize</span>
              </summary>
            <section aria-label="Notes and tasks" className="grid gap-4 border-t border-border/70 p-3 md:grid-cols-2">
              <div className="min-w-0 space-y-2">
                <h3 className="text-sm font-semibold">
                  Internal notes <span className="font-normal text-muted-foreground">· only your team sees these</span>
                </h3>
                {sealed ? (
                  <p className="text-xs text-muted-foreground">AIRnyc message: add notes in the AIRnyc case instead.</p>
                ) : (
                  <ActionForm action={addMessageNoteAction.bind(null, a.id)} className="space-y-1.5">
                    <Textarea id="message-note" name="body" required maxLength={10000} rows={2} placeholder="Add a note for the team… type @ to tag someone" aria-label="Internal note" className="min-h-14 bg-card text-sm" />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <TagButtons target="message-note" people={side.staff.filter((p) => p.id !== user.id).map((p) => ({ id: p.id, tag: tagName(p, side.staff) }))} />
                      <SubmitButton size="xs">Add note</SubmitButton>
                    </div>
                  </ActionForm>
                )}
                {side.notes.length > 0 ? (
                  <ul className="space-y-1.5">
                    {side.notes.map((n) => (
                      <li key={n.id} className="rounded-md border border-amber-300/50 bg-amber-50 px-2.5 py-1.5 text-sm dark:border-amber-800/60 dark:bg-amber-950/30">
                        <p className="break-words whitespace-pre-line">{n.sensitive ? "AIRnyc note (protected)" : n.body}</p>
                        <p className="mt-0.5 text-[11px] text-muted-foreground">
                          {n.authorName ?? "Team"} · {fmtDate(n.at, true)}
                          {!n.onThis && " · on this contact/job"}
                          {n.mentions.length > 0 && ` · tagged ${n.mentions.map((id) => (id === user.id ? "you" : (side.staff.find((p) => p.id === id)?.name ?? "someone"))).join(", ")}`}
                        </p>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-muted-foreground">No notes yet.</p>
                )}
              </div>

              <div className="min-w-0 space-y-2">
                <h3 className="text-sm font-semibold">
                  Tasks <span className="font-normal text-muted-foreground">· also on the Tasks page</span>
                </h3>
                <ActionForm action={addMessageTaskAction.bind(null, a.id)} className="flex flex-wrap items-center gap-1.5">
                  <Input name="title" required maxLength={300} placeholder="e.g. Call back with availability" aria-label="Task" className="h-8 min-w-0 flex-[1_1_12rem] bg-card text-sm" />
                  <Input name="dueAt" type="date" aria-label="Due date" className="h-8 w-auto bg-card text-sm" />
                  <NativeSelect name="assignee" defaultValue={user.id} aria-label="Assign to" className="h-8 w-auto bg-card text-sm">
                    {side.staff.map((p) => (
                      <option key={p.id} value={p.id}>{p.id === user.id ? "Me" : p.name}</option>
                    ))}
                  </NativeSelect>
                  <SubmitButton size="xs">Add task</SubmitButton>
                </ActionForm>
                {side.tasks.length > 0 ? (
                  <ul className="divide-y divide-border/60 rounded-md border bg-card">
                    {side.tasks.map((t) => {
                      const done = t.status === "DONE";
                      const late = !done && t.dueAt && t.dueAt < now;
                      return (
                        <li key={t.id} className="flex items-center gap-2 px-2.5 py-1.5 text-sm">
                          <form action={toggleTaskDoneAction.bind(null, t.id, !done)}>
                            <button type="submit" aria-label={done ? `Reopen ${t.title}` : `Mark ${t.title} done`} className={cn("flex size-4 items-center justify-center rounded border", done ? "border-primary bg-primary text-primary-foreground" : "border-input bg-card hover:border-primary")}>
                              {done && <span className="text-[10px] leading-none">✓</span>}
                            </button>
                          </form>
                          <span className={cn("min-w-0 flex-1 truncate", done && "text-muted-foreground line-through")}>{t.title}</span>
                          <span className={cn("shrink-0 text-xs", late ? "font-medium text-destructive" : "text-muted-foreground")}>
                            {t.assignee === user.id ? "Me" : (t.assigneeName ?? "Unassigned")}
                            {t.dueAt && ` · ${late ? "overdue " : "due "}${fmtDate(t.dueAt)}`}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p className="text-xs text-muted-foreground">No tasks yet.</p>
                )}
              </div>
            </section>
            </details>
          </div>
        </article>
      </div>
      <InboxKeys prevHref={prev} nextHref={next} />
    </>
  );
}

/** The default Messages view: one conversation per person/company, chat thread in the middle, client on the right. */
type SearchParams = Awaited<PageProps<"/inbox">["searchParams"]>;
const OUT_CHANNEL = { email: "EMAIL", phone: "SMS" } as const;
/** The New button sits on the dark summary card, so it is white. */
const NEW_BUTTON = "rounded-full bg-white px-4 text-[#0c1f14] hover:bg-white/90";
const NEW_MESSAGE = { email: { label: "New email", initial: { channel: "EMAIL" as const } }, phone: { label: "New text", initial: { channel: "SMS" as const } } };

/**
 * Which side of Messages to show. `?ch=` wins; a link straight to a message (`id=`) or a conversation
 * (`c=`) without it opens on that message's side (a conversation: its newest message); else Email.
 */
async function resolveChannel(user: Awaited<ReturnType<typeof requireStaff>>, sp: SearchParams): Promise<MsgChannel> {
  if (isChannel(sp.ch)) return sp.ch;
  const id = typeof sp.id === "string" && /^[0-9a-f-]{36}$/i.test(sp.id) ? sp.id : null;
  const c = typeof sp.c === "string" && /^[cpdemg]:/.test(sp.c) ? sp.c.slice(0, 400) : null;
  if (!id && !c) return "email";
  const [row] = await user.db((tx) =>
    tx
      .select({ type: s.activities.type })
      .from(s.activities)
      .where(id ? eq(s.activities.id, id) : and(inArray(s.activities.type, ["EMAIL_IN", "EMAIL_OUT", "SMS", "CALL"]), conversationWhere(c!)))
      .orderBy(desc(s.activities.occurredAt))
      .limit(1),
  );
  return channelOf(row?.type);
}

async function conversationsPage(user: Awaited<ReturnType<typeof requireStaff>>, { sp, now, ch }: { sp: SearchParams; now: Date; ch: MsgChannel }) {
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 100) : "";
  const view: InboxView = sp.view === "mine" || sp.view === "unassigned" ? sp.view : "team";
  const tab: ConvTab = CONV_TABS.find((t) => t === sp.tab) ?? "all";
  const c = typeof sp.c === "string" && /^[cpdemg]:/.test(sp.c) ? sp.c.slice(0, 400) : null;
  const tag = tagParam(sp.tag);
  // The list shows the newest LIST_PAGE conversations; "Show more" asks for more (?n=). Each row is a few KB
  // of page, and sending all 500 every time made opening Messages and every click slow to download.
  const shown = Math.min(500, Math.max(LIST_PAGE, Math.floor(Number(sp.n)) || LIST_PAGE));
  const sw = stopwatch(sp.timing === "1");
  const pageStart = performance.now();
  // Three independent reads at once, each on its own connection: the conversation list (and the open
  // conversation), the small lookups, and the unread counts. One after another they added up.
  const [main, side, unreadRaw] = await sw.step("whole database part", () => Promise.all([user.db(async (tx) => {
    let all = await sw.step("conversation list", () => listConversations(tx, { me: user.id, q, channel: ch }));
    if (tag) {
      // "Tagged …" filter: only conversations with a person carrying that tag.
      const tagged = new Set((await tx.select({ id: s.contactTags.contactId }).from(s.contactTags).where(eq(s.contactTags.tagId, tag))).map((r) => r.id));
      all = all.filter((r) => r.contactId && tagged.has(r.contactId));
    }
    // @ Mentions: conversations with a note that tags me and that I haven't opened since.
    const tg = await sw.step("@ mentions", () => loadTagged(tx, user.id));
    const taggedKeys = new Set(
      tg.unseen.length ? (await tx.select({ key: keySql }).from(s.activities).where(inArray(s.activities.id, tg.unseen))).map((r) => r.key) : [],
    );
    const selected = (c && all.find((r) => r.key === c)) || null;
    const thread = selected ? await sw.step("open conversation", () => loadThread(tx, selected.key, ch)) : [];
    if (selected) {
      // Opening a conversation reads it for me: here, in the classic boxes, and any @tags in it.
      const ids = thread.flatMap((i) => (i.kind === "message" ? [i.a.id] : []));
      await sw.step("mark as read", async () => {
        await markConversationRead(tx, user.id, [selected.key], ch);
        await setRead(tx, user.id, ids, true);
        await markMentionsSeen(tx, user.id, ids);
      });
      taggedKeys.delete(selected.key);
    }
    const scoped = filterConversations(all, view, "all");
    // Names for the people in group texts (those who are CRM contacts), by phone number.
    const groupPhones = [...new Set(all.flatMap((r) => r.group ?? []))];
    const people: Record<string, { id: string; name: string; doNotContact: boolean }> = {};
    if (groupPhones.length) {
      const known = await tx
        .select({ id: s.contacts.id, firstName: s.contacts.firstName, lastName: s.contacts.lastName, phones: s.contacts.phones, doNotContact: s.contacts.doNotContact })
        .from(s.contacts)
        .where(and(isNull(s.contacts.archivedAt), sql`${s.contacts.phones} && ${sql.param(groupPhones)}::text[]`));
      for (const c of known) for (const ph of c.phones ?? []) if (groupPhones.includes(ph) && !people[ph]) people[ph] = { id: c.id, name: [c.firstName, c.lastName].filter(Boolean).join(" ") || ph, doNotContact: c.doNotContact };
    }
    const protectedConv = thread.some((i) => i.kind === "message" && (i.a.sensitive || i.a.airnycCaseId));
    const allRows = filterConversations(all, view, tab, taggedKeys);
    // Enough rows to include the open conversation, even when it is further down.
    const at = selected ? allRows.findIndex((r) => r.key === selected.key) : -1;
    const rows = allRows.slice(0, Math.max(shown, at + 1));
    // Tags of the people in the list (AIRnyc-protected rows show none) and of the open conversation's person.
    const contactIds = [...new Set([...rows.filter((r) => !r.sensitive).map((r) => r.contactId), selected && !protectedConv ? selected.contactId : null].filter((v): v is string => !!v))];
    const tagMap = await sw.step("tags", () => tagsForMany(tx, "contact", contactIds));
    return {
      rows,
      totalRows: allRows.length,
      rowTags: Object.fromEntries(tagMap) as Record<string, Tag[]>,
      tabCounts: Object.fromEntries(
        CONV_TABS.map((t) => [t, t === "unread" ? scoped.reduce((n, r) => n + (r.key === selected?.key ? 0 : r.unread), 0) : filterConversations(all, view, t, taggedKeys).length]),
      ) as Record<ConvTab, number>,
      unassigned: filterConversations(all, "unassigned", "all").length,
      selected,
      thread,
      people,
      // A group has no single client: its panel lists the people in it instead.
      panel: selected?.contactId && !protectedConv && !selected.group ? await sw.step("contact panel", () => loadContactPanel(tx, selected.contactId!, now)) : null,
      assignee: selected ? ((await assignmentFor(tx, selected.key))?.assignee ?? "") : "",
    };
  }),
  user.db(async (tx) => ({
      allTags: await sw.step("tag list", () => listTags(tx)),
      members: await sw.step("team members", () => teamMembers(tx)),
      lines: await tx.select({ id: s.phoneLines.id, label: s.phoneLines.label, lineKey: s.phoneLines.lineKey }).from(s.phoneLines),
      templates: await tx.select({ key: s.messageTemplates.key, name: s.messageTemplates.name, channel: s.messageTemplates.channel }).from(s.messageTemplates).where(eq(s.messageTemplates.active, true)),
      defaultFromEmail: (await tx.select({ v: s.settings.defaultFromEmail }).from(s.settings))[0]?.v ?? "sales@ess-nyc.com",
      toFile: (await sw.step("to file count", () => tx.select({ n: count() }).from(s.activities).where(and(inboxReviewWhere, inArray(s.activities.type, [...CHANNEL_TYPES[ch]])))))[0].n,
      toApprove: (await tx.select({ n: count() }).from(s.outboundMessages).where(and(inArray(s.outboundMessages.status, [...OUTBOX_WAITING]), eq(s.outboundMessages.channel, OUT_CHANNEL[ch]))))[0].n,
  })),
  user.db((tx) => sw.step("unread counts", () => unreadByChannel(tx, user.id))),
  ]));
  // Read at the same time as the conversation is marked read, so take the one just opened off by hand.
  const channelUnread = { ...unreadRaw, [ch]: Math.max(0, unreadRaw[ch] - (main.selected?.unread ?? 0)) };
  const data = { ...main, ...side, channelUnread };
  if (sw.on) await sw.step("menu badges (every page)", () => user.db((tx) => navCounts(tx, user.id)));
  const composeProps = { lines: data.lines.map((l) => ({ id: l.id, label: l.label })), templates: data.templates, defaultFromEmail: data.defaultFromEmail, isOwner: user.role === "OWNER" };
  const what = ch === "phone" ? "texts and calls" : "emails";
  const chq = ch === "phone" ? "ch=phone&" : "";
  const viewq = view === "team" ? "" : `view=${view}&`;
  const header = (
    <MessagesHeader
      channel={ch}
      active="conversations"
      description={view === "mine" ? `Your ${what}: the ones you received and sent, and anything assigned to you.` : view === "unassigned" ? `${ch === "phone" ? "Texts and calls" : "Emails"} nobody is looking after yet.` : `Everyone's ${what}, one conversation per person or company.`}
      stats={[
        { label: "Unread", value: data.tabCounts.unread, href: `/inbox?${chq}${viewq}tab=unread`, icon: MailOpen, hot: true },
        { label: "Needs reply", value: data.tabCounts.waiting, href: `/inbox?${chq}${viewq}tab=waiting`, icon: Reply },
        { label: "Unassigned", value: data.unassigned, href: `/inbox?${chq}view=unassigned`, icon: UserRoundX },
        { label: "To file", value: data.toFile, href: `/inbox?${chq}box=review`, icon: FolderInput },
      ]}
      action={<NewMessageButton {...composeProps} {...NEW_MESSAGE[ch]} className={NEW_BUTTON} />}
      toFile={data.toFile}
      toApprove={data.toApprove}
      channelUnread={data.channelUnread}
      channelHref={(c) => (c === "phone" ? "/inbox?ch=phone" : "/inbox")}
    />
  );
  const timing = sw.on ? (
    <div className="mt-3 rounded-lg border bg-card p-3 text-xs">
      <p className="font-semibold">Page timing (ms): {Math.round(performance.now() - pageStart)} total on the server</p>
      <ul className="mt-1 grid grid-cols-2 gap-x-4 sm:grid-cols-3">
        {sw.laps.map((l, i) => (
          <li key={i} className="flex justify-between gap-2 tabular-nums">
            <span>{l.label}</span>
            <span className={l.ms > 300 ? "font-semibold text-red-700" : ""}>{l.ms}</span>
          </li>
        ))}
      </ul>
    </div>
  ) : null;
  return (
    <ConversationsView
      header={<>{header}{timing}</>}
      rows={data.rows}
      totalRows={data.totalRows}
      tabCounts={data.tabCounts}
      view={view}
      tab={tab}
      q={q}
      selected={data.selected}
      thread={data.thread}
      panel={data.panel}
      people={data.people}
      tag={tag ?? null}
      allTags={data.allTags}
      rowTags={data.rowTags}
      assignee={data.assignee}
      members={data.members}
      me={user.id}
      lines={data.lines}
      defaultFromEmail={data.defaultFromEmail}
      now={now}
      channel={ch}
    />
  );
}
