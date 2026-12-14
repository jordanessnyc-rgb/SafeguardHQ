import Link from "next/link";
import { ArrowLeft, ArrowUpRight, AtSign, CheckCheck, ChevronDown, Tags, Clock3, CornerUpLeft, EyeOff, Inbox, Lock, Mail, MailOpen, MessageSquare, Phone, PhoneCall, PhoneIncoming, PhoneMissed, PhoneOutgoing, Reply, Search, Star, UserRound, UserRoundX, Users } from "lucide-react";
import type { ReactNode } from "react";
import { buttonVariants } from "@/components/ui/button";
import { EmptyThreadArt, Waveform } from "@/components/inbox/art";
import { ContactPanel, UnknownSenderPanel } from "@/components/team/contact-panel";
import { MentionText } from "@/components/team/mention-text";
import { ScrollToNewest } from "@/app/(app)/contacts/[id]/conversation-bits";
import { fmtDate } from "@/lib/labels";
import { formatPhone } from "@/lib/phone";
import { TZ } from "@/lib/time";
import type { ContactPanelData } from "@/lib/team/contact-panel";
import { needsReply, type ConversationRow, type ConvTab, type ThreadItem } from "@/lib/team/conversations";
import type { InboxView } from "@/lib/team/inbox";
import type { Member } from "@/lib/team/mentions";
import { cn } from "@/lib/utils";
import { TagChip, TagRow } from "@/components/tag-chip";
import type { Tag } from "@/lib/tag-style";
import { AssignForm } from "./assign-form";
import { BulkBar, ConversationComposer, type Channel } from "./conversations-client";
import type { MsgChannel } from "@/lib/inbox/channel";
import { assignConversationAction, bulkConversationAction, sendInConversationAction, setNeedsReplyAction, toggleStarAction } from "./team-actions";
import { addMessageTaskAction } from "./side-actions";
import { ActionForm, SubmitButton } from "@/components/forms";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";

/** "Add a task" under the client panel: linked to this person/job and to the conversation's last message. */
function AddTaskForm({ activityId, members, me }: { activityId: string; members: Member[]; me: string }) {
  return (
    <ActionForm action={addMessageTaskAction.bind(null, activityId)} className="mt-4 space-y-1.5 border-t pt-3">
      <div className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Add a task</div>
      <Input name="title" required maxLength={300} placeholder="e.g. Call back with availability" aria-label="Task" className="h-8 text-sm" />
      <div className="flex gap-1.5">
        <Input name="dueAt" type="date" aria-label="Due date" className="h-8 min-w-0 flex-1 text-sm" />
        <NativeSelect name="assignee" defaultValue={me} aria-label="Assign to" className="h-8 w-auto text-sm">
          {members.map((m) => <option key={m.id} value={m.id}>{m.id === me ? "Me" : m.name}</option>)}
        </NativeSelect>
      </div>
      <SubmitButton size="xs">Add task</SubmitButton>
    </ActionForm>
  );
}

const dayKey = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: TZ });
const dayLabel = (d: Date, now: Date) => (dayKey(d) === dayKey(now) ? "Today" : d.toLocaleDateString("en-US", { timeZone: TZ, month: "short", day: "numeric", year: d.getFullYear() === now.getFullYear() ? undefined : "numeric" }));
const clock = (d: Date) => d.toLocaleTimeString("en-US", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
const listTime = (d: Date, now: Date) => (dayKey(d) === dayKey(now) ? clock(d) : d.toLocaleDateString("en-US", { timeZone: TZ, month: "short", day: "numeric" }));
const initials = (name: string) => name.replace(/[^\p{L}\p{N} ]/gu, "").split(/\s+/).filter(Boolean).map((w) => w[0]).slice(0, 2).join("").toUpperCase() || "#";
const AVATAR = ["from-sky-400 to-blue-600", "from-rose-400 to-pink-600", "from-violet-400 to-purple-600", "from-amber-400 to-orange-600", "from-teal-400 to-emerald-600", "from-indigo-400 to-indigo-600"];
const tint = (name: string) => AVATAR[[...name].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % AVATAR.length];

type People = Record<string, { id: string; name: string; doNotContact?: boolean }>;
const personLabel = (phone: string, people: People) => people[phone]?.name ?? formatPhone(phone);
/** "Sam Sample, (347) 555-0111 +2": the people in a group text. */
function groupName(group: string[], people: People) {
  const names = group.map((ph) => personLabel(ph, people));
  return names.length > 3 ? `${names.slice(0, 2).join(", ")} +${names.length - 2}` : names.join(", ") || "Group text";
}

export function rowName(r: Pick<ConversationRow, "firstName" | "lastName" | "address"> & { key?: string; group?: string[] | null }, people: People = {}) {
  if (r.group) return groupName(r.group, people);
  const n = [r.firstName, r.lastName].filter(Boolean).join(" ");
  if (n) return n;
  // A company not in the CRM is one conversation for everyone there: show the company's domain.
  if (r.key?.startsWith("d:")) return r.key.slice(2);
  return r.address?.startsWith("+") ? formatPhone(r.address) : (r.address ?? "Unknown");
}

function Avatar({ name, channel, className, group }: { name: string; channel?: string; className?: string; group?: boolean }) {
  const Icon = channel === "SMS" ? MessageSquare : channel === "CALL" ? PhoneCall : channel ? Mail : null;
  return (
    <span aria-hidden className={cn("relative flex size-10 shrink-0 items-center justify-center rounded-full bg-linear-to-br text-xs font-semibold text-white shadow-xs", group ? "from-slate-500 to-slate-700" : tint(name), className)}>
      {group ? <Users className="size-[45%]" /> : initials(name)}
      {Icon && <Icon className="absolute -right-1 -bottom-1 size-4 rounded-full bg-card p-[3px] text-primary shadow-xs ring-1 ring-black/[0.06]" />}
    </span>
  );
}

const TABS: { key: ConvTab; label: string; icon: typeof Inbox }[] = [
  { key: "all", label: "All", icon: Inbox },
  { key: "unread", label: "Unread", icon: MailOpen },
  { key: "waiting", label: "Needs reply", icon: Reply },
  { key: "starred", label: "Starred", icon: Star },
  { key: "recent", label: "Recent", icon: Clock3 },
  { key: "unknown", label: "Not in CRM", icon: UserRoundX },
  { key: "mentions", label: "@ Mentions", icon: AtSign },
];
const VIEWS: { key: InboxView; label: string }[] = [
  { key: "team", label: "Team inbox" },
  { key: "mine", label: "My inbox" },
  { key: "unassigned", label: "Unassigned" },
];
const EMPTY: Record<ConvTab, string> = {
  all: "No conversations yet.",
  unread: "You're all caught up. Nothing unread.",
  waiting: "Nobody is waiting on a reply.",
  starred: "Star a conversation to keep it here.",
  recent: "Conversations you open show up here.",
  unknown: "Everyone here is already in the CRM.",
  mentions: "Nobody has tagged you in a comment.",
};

/** How many conversations the list shows before "Show more" (the page uses the same number). */
export const LIST_PAGE = 60;

export type ConversationsViewProps = {
  header: ReactNode;
  /** The rows shown (the newest ones, see LIST_PAGE) out of `totalRows` in this view and tab. */
  rows: ConversationRow[];
  totalRows: number;
  tabCounts: Record<ConvTab, number>;
  view: InboxView;
  tab: ConvTab;
  q: string;
  selected: ConversationRow | null;
  thread: ThreadItem[];
  panel: ContactPanelData | null;
  /** CRM contacts among the people in group texts, by phone number. */
  people: People;
  /** The "?tag=" filter (a tag id), every tag for the picker, and each listed person's tags by contact id. */
  tag: string | null;
  allTags: Tag[];
  rowTags: Record<string, Tag[]>;
  assignee: string;
  members: Member[];
  me: string;
  lines: { id: string; label: string; lineKey: string }[];
  defaultFromEmail: string;
  now: Date;
  /** Email, or Phone & texts: this view only ever shows one. */
  channel: MsgChannel;
};

/** Messages as conversations: list (left), chat thread (middle), client panel (right). */
export function ConversationsView(p: ConversationsViewProps) {
  const { rows, view, tab, q, selected, thread, members, me, now } = p;
  const href = (o: { view?: InboxView; tab?: ConvTab; c?: string | null; tag?: string | null; n?: number }) => {
    const sp = new URLSearchParams();
    // Keep "Show more" while clicking around the same list; a new view, tab or tag starts short again.
    const n = o.n ?? (o.view === undefined && o.tab === undefined && o.tag === undefined ? rows.length : 0);
    if (n > LIST_PAGE) sp.set("n", String(n));
    if (p.channel === "phone") sp.set("ch", "phone");
    const v = o.view ?? view;
    const t = o.tab ?? tab;
    if (v !== "team") sp.set("view", v);
    if (t !== "all") sp.set("tab", t);
    if (q) sp.set("q", q);
    const tg = o.tag === undefined ? p.tag : o.tag;
    if (tg) sp.set("tag", tg);
    const c = o.c === undefined ? selected?.key : o.c;
    if (c) sp.set("c", c);
    return sp.size ? `/inbox?${sp}` : "/inbox";
  };
  const activeTag = p.allTags.find((t) => t.id === p.tag) ?? null;
  const memberName = (id: string | null) => members.find((m) => m.id === id)?.name ?? "Someone";
  const people = p.people;
  const group = selected?.group ?? null;
  const name = selected ? rowName(selected, people) : "";
  const messages = thread.flatMap((i) => (i.kind === "message" ? [i.a] : []));
  const last = messages.at(-1);
  const lastInboundEmail = [...messages].reverse().find((m) => m.type === "EMAIL_IN");
  const protectedConv = messages.some((m) => m.sensitive || m.airnycCaseId);
  // A group has no single number to call or text.
  const phone = group ? null : selected?.address?.startsWith("+") ? selected.address : (p.panel?.contact.phones[0] ?? null);
  const emailTo = selected?.address?.includes("@") ? selected.address : (p.panel?.contact.emails[0] ?? null);
  const smsLine = last?.channelLine ? p.lines.find((l) => l.lineKey === last.channelLine) : undefined;
  const initialChannel: Channel = p.channel === "phone" ? "SMS" : "EMAIL";

  // Thread grouped by day.
  const days: { key: string; label: string; items: ThreadItem[] }[] = [];
  for (const it of thread) {
    const at = it.kind === "message" ? it.a.occurredAt : it.createdAt;
    const k = dayKey(at);
    if (days.at(-1)?.key !== k) days.push({ key: k, label: dayLabel(at, now), items: [] });
    days.at(-1)!.items.push(it);
  }

  return (
    <>
      {/* On a phone, an open conversation gets the whole screen. */}
      <div className={cn(selected && "hidden lg:block")}>{p.header}</div>
      <div className="panel grid overflow-hidden rounded-3xl lg:h-[calc(100dvh-14.5rem)] lg:min-h-[30rem] lg:grid-cols-[22rem_minmax(0,1fr)] xl:grid-cols-[22rem_minmax(0,1fr)_19rem]">
        {/* ---------- conversation list ---------- */}
        <nav aria-label="Conversations" className={cn("flex min-h-0 min-w-0 flex-col border-r border-border/70 bg-muted/30", selected && "hidden lg:flex")}>
          <div className="space-y-2.5 px-3 pt-3">
            <div className="flex items-center justify-between gap-2">
              <details className="group relative">
                <summary className="flex cursor-pointer list-none items-center gap-1 text-base font-semibold">
                  {VIEWS.find((v) => v.key === view)!.label}
                  <ChevronDown className="size-4 text-muted-foreground transition-transform group-open:rotate-180" />
                </summary>
                <div className="absolute top-8 left-0 z-20 w-44 rounded-xl bg-popover p-1 shadow-pop ring-1 ring-black/[0.08] dark:ring-white/10">
                  {VIEWS.map((v) => (
                    <Link key={v.key} href={href({ view: v.key, c: null })} className={cn("block rounded-lg px-2.5 py-1.5 text-sm hover:bg-muted", v.key === view && "font-semibold text-primary")}>
                      {v.label}
                    </Link>
                  ))}
                </div>
              </details>
              <span className="flex items-center gap-2">
                <span className="text-xs text-muted-foreground tabular-nums">{p.totalRows} {p.totalRows === 1 ? "conversation" : "conversations"}</span>
                {p.allTags.length > 0 && (
                  <details key={p.tag ?? "any"} className="group relative">
                    <summary aria-label="Filter by tag" title="Filter by tag" className={cn("flex h-7 cursor-pointer list-none items-center gap-1 rounded-full border px-2 text-xs font-medium", activeTag ? "border-primary/40 bg-primary/10 text-primary" : "border-border bg-card text-muted-foreground hover:text-foreground")}>
                      <Tags aria-hidden className="size-3.5" />
                      <span className="max-w-24 truncate">{activeTag ? activeTag.name : "Tag"}</span>
                    </summary>
                    <div className="absolute top-8 right-0 z-20 max-h-72 w-52 overflow-y-auto rounded-xl bg-popover p-1 shadow-pop ring-1 ring-black/[0.08] dark:ring-white/10">
                      <Link href={href({ tag: null, c: null })} className={cn("block rounded-lg px-2.5 py-1.5 text-sm hover:bg-muted", !activeTag && "font-semibold text-primary")}>Any tag</Link>
                      {p.allTags.map((t) => (
                        <Link key={t.id} href={href({ tag: t.id, c: null })} className={cn("flex rounded-lg px-2 py-1 hover:bg-muted", t.id === p.tag && "bg-muted")}>
                          <TagChip tag={t} />
                        </Link>
                      ))}
                    </div>
                  </details>
                )}
              </span>
            </div>
            <form role="search" className="relative">
              {p.channel === "phone" && <input type="hidden" name="ch" value="phone" />}
              {view !== "team" && <input type="hidden" name="view" value={view} />}
              {tab !== "all" && <input type="hidden" name="tab" value={tab} />}
              {p.tag && <input type="hidden" name="tag" value={p.tag} />}
              <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
              <input name="q" type="search" defaultValue={q} placeholder={p.channel === "phone" ? "Search names, numbers or texts" : "Search names, addresses or emails"} aria-label="Search conversations" className="h-9 w-full rounded-full border bg-card pr-3 pl-9 text-sm shadow-xs outline-none focus:border-primary/50 focus:ring-3 focus:ring-primary/10" />
            </form>
          </div>
          <div className="flex gap-1.5 overflow-x-auto border-b px-3 pt-2.5 pb-2.5 [scrollbar-width:none]">
            {TABS.map(({ key, label, icon: Icon }) => {
              const n = key === "unread" ? p.tabCounts.unread : key === "waiting" || key === "mentions" ? p.tabCounts[key] : 0;
              return (
                <Link key={key} href={href({ tab: key, c: null })} aria-current={tab === key ? "page" : undefined} className={cn("flex h-7 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium whitespace-nowrap transition-colors", tab === key ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-muted-foreground hover:border-primary/40 hover:text-foreground")}>
                  <Icon className="size-3.5" aria-hidden />
                  {label}
                  {n > 0 && <span className={cn("rounded-full px-1.5 text-[10px] leading-4 font-semibold tabular-nums", tab === key ? "bg-primary-foreground text-primary" : "bg-primary/10 text-primary")}>{n > 999 ? "999+" : n}</span>}
                </Link>
              );
            })}
          </div>
          <form action={bulkConversationAction} className="flex min-h-0 flex-1 flex-col">
            <input type="hidden" name="ch" value={p.channel} />
            <BulkBar />
            {rows.length === 0 ? (
              <div className="flex flex-col items-center px-6 py-10 text-center">
                <EmptyThreadArt className="w-36 opacity-80" />
                <p className="mt-3 text-sm text-muted-foreground">{q ? `No conversations match "${q}".` : EMPTY[tab]}</p>
              </div>
            ) : (
              <ul className="min-h-0 flex-1 space-y-0.5 overflow-y-auto p-1.5">
                {rows.map((r) => {
                  const n = rowName(r, people);
                  const active = r.key === selected?.key;
                  const unread = active ? 0 : r.unread;
                  return (
                    <li key={r.key} className={cn("group relative flex gap-2 rounded-xl px-2 py-2.5 transition-colors", active ? "bg-card shadow-card ring-1 ring-primary/25" : unread ? "bg-primary/[0.05] hover:bg-card" : "hover:bg-card/80")}>
                      {active && <span aria-hidden className="absolute inset-y-2.5 left-0 w-1 rounded-r-full bg-primary" />}
                      <input type="checkbox" name="key" value={r.key} aria-label={`Select ${n}`} className={cn("mt-3.5 size-3.5 shrink-0 accent-primary transition-opacity lg:opacity-40 lg:group-hover:opacity-100 lg:checked:opacity-100 lg:focus-visible:opacity-100")} />
                      <Link href={href({ c: r.key })} scroll={false} className="flex min-w-0 flex-1 gap-2.5">
                        <Avatar name={n} group={Boolean(r.group)} channel={r.lastType === "SMS" ? "SMS" : r.lastType === "CALL" ? "CALL" : "EMAIL"} />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-baseline gap-2">
                            <span className={cn("truncate text-sm", unread ? "font-bold" : "font-semibold")}>{n}</span>
                            <span className={cn("ml-auto shrink-0 text-[11px] tabular-nums", unread ? "font-semibold text-primary" : "text-muted-foreground")}>{listTime(r.lastAt, now)}</span>
                          </span>
                          {p.channel === "email" && !r.sensitive && r.lastSubject && <span className={cn("block truncate text-xs", unread ? "font-semibold" : "font-medium text-foreground/80")}>{r.lastSubject}</span>}
                          <span className={cn("flex items-center gap-1 text-xs", unread ? "text-foreground" : "text-muted-foreground")}>
                            {r.sensitive ? <Lock aria-hidden className="size-3 shrink-0" /> : r.lastType === "CALL" ? <PhoneCall aria-hidden className="size-3 shrink-0" /> : r.lastDirection === "OUTBOUND" ? <CornerUpLeft aria-hidden className="size-3 shrink-0" /> : null}
                            <span className="truncate">
                              {r.sensitive ? "AIRnyc — protected" : r.lastType === "CALL" ? (r.lastDirection === "OUTBOUND" ? "You called" : "Call") : r.lastDirection === "OUTBOUND" ? `You: ${r.snippet ?? ""}` : r.snippet || r.lastSubject || "(no text)"}
                            </span>
                          </span>
                          {r.group && <span className="mt-1 mr-1 inline-flex items-center gap-1 rounded-full bg-slate-100 px-1.5 text-[10px] leading-4 font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-200"><Users aria-hidden className="size-2.5" /> Group · {r.group.length}</span>}
                          {r.owner && <span className="mt-1 inline-block max-w-full truncate rounded-full bg-muted px-1.5 text-[10px] leading-4 font-medium text-muted-foreground">{r.owner === me ? "Yours" : memberName(r.owner)}</span>}
                          {r.contactId && !r.sensitive && <TagRow tags={p.rowTags[r.contactId]} className="mt-1 [&>span]:h-5 [&>span]:text-[10px]" />}
                        </span>
                      </Link>
                      <span className="flex shrink-0 flex-col items-end gap-1.5">
                        {unread > 0 ? <span className="min-w-5 rounded-full bg-primary px-1.5 text-center text-[11px] leading-5 font-semibold text-primary-foreground tabular-nums">{unread}</span> : <span className="h-5" />}
                        <button formAction={toggleStarAction.bind(null, r.key)} aria-label={r.starred ? `Unstar ${n}` : `Star ${n}`} className={cn("text-muted-foreground transition-opacity hover:text-amber-500", !r.starred && "lg:opacity-0 lg:group-hover:opacity-100 lg:focus-visible:opacity-100")}>
                          <Star className={cn("size-4", r.starred && "fill-amber-400 text-amber-500")} />
                        </button>
                      </span>
                    </li>
                  );
                })}
                {p.totalRows > rows.length && (
                  <li className="px-2 py-2">
                    <Link href={href({ n: rows.length + 100 })} scroll={false} className="block rounded-lg py-2 text-center text-xs font-medium text-primary hover:bg-card">
                      Show more ({p.totalRows - rows.length} older)
                    </Link>
                  </li>
                )}
              </ul>
            )}
          </form>
        </nav>

        {/* ---------- thread ---------- */}
        <section aria-label="Conversation" className={cn("flex min-h-0 min-w-0 flex-col", !selected && "hidden lg:flex")}>
          {!selected ? (
            <div className="m-auto flex max-w-sm flex-col items-center p-8 text-center">
              <EmptyThreadArt className="w-56" />
              <h2 className="mt-4 text-lg font-semibold tracking-tight">{rows.length ? "Pick a conversation" : p.channel === "phone" ? "No texts or calls here yet" : "No emails here yet"}</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                {p.channel === "phone" ? "Choose someone on the left to see their texts and calls, reply, or leave a note for the team." : "Choose someone on the left to see their emails, reply, or leave a note for the team."}
              </p>
            </div>
          ) : (
            <>
              <div className="flex items-center gap-3 bg-card px-4 pt-3 pb-2.5">
                <Link href={href({ c: null })} aria-label="Back to all conversations" className={cn(buttonVariants({ size: "icon-sm", variant: "ghost" }), "-ml-1.5 lg:hidden")}><ArrowLeft /></Link>
                <Avatar name={name} group={Boolean(group)} className="size-11 text-sm" />
                <div className="min-w-0 flex-1">
                  {selected.contactId && !group ? (
                    <Link href={`/contacts/${selected.contactId}`} className="block truncate text-base font-semibold hover:underline">{name}</Link>
                  ) : (
                    <span className="block truncate text-base font-semibold">{name}</span>
                  )}
                  <span className="block truncate text-xs text-muted-foreground">
                    {group ? `Group text · ${group.length} people` : [p.panel?.contact.orgName, selected.address?.startsWith("+") ? formatPhone(selected.address) : selected.address].filter(Boolean).join(" · ")}
                  </span>
                </div>
                {needsReply(selected) ? (
                  <form action={setNeedsReplyAction.bind(null, selected.key, false)}>
                    <button type="submit" title="Take this out of Needs reply" className={cn(buttonVariants({ size: "sm", variant: "outline" }))}>
                      <CheckCheck /> <span className="hidden sm:inline">No reply needed</span>
                    </button>
                  </form>
                ) : (
                  <form action={setNeedsReplyAction.bind(null, selected.key, true)}>
                    <button type="submit" title="Put this in Needs reply" className={cn(buttonVariants({ size: "sm", variant: "outline" }))}>
                      <Reply /> <span className="hidden sm:inline">Needs reply</span>
                    </button>
                  </form>
                )}
                <form action={toggleStarAction.bind(null, selected.key)}>
                  <button type="submit" aria-label={selected.starred ? "Unstar" : "Star"} className={cn(buttonVariants({ size: "icon-sm", variant: "ghost" }))}>
                    <Star className={cn(selected.starred && "fill-amber-400 text-amber-500")} />
                  </button>
                </form>
                {phone && (
                  <a href={`tel:${phone}`} className={buttonVariants({ size: "sm", variant: "outline" })}><Phone /> Call</a>
                )}
              </div>
              {last && (
                <div className="flex items-center gap-2 border-b bg-card px-4 pb-2.5 text-xs text-muted-foreground">
                  <UserRound aria-hidden className="size-3.5" />
                  <span className="shrink-0">Looked after by</span>
                  <AssignForm action={assignConversationAction.bind(null, last.id)} members={members} current={p.assignee} />
                </div>
              )}

              <ScrollToNewest className="min-h-0 flex-1 space-y-4 overflow-y-auto bg-muted/30 bg-[radial-gradient(circle_at_1px_1px,color-mix(in_oklch,var(--color-primary)_9%,transparent)_1px,transparent_0)] bg-[length:20px_20px] px-4 py-5 sm:px-6">
                {days.map((d) => (
                  <div key={d.key} className="space-y-3.5">
                    <div className="flex items-center gap-3">
                      <span className="h-px flex-1 bg-border" />
                      <span className="rounded-full bg-card px-3 py-0.5 text-[11px] font-medium text-muted-foreground shadow-xs ring-1 ring-black/[0.05] dark:ring-white/10">{d.label}</span>
                      <span className="h-px flex-1 bg-border" />
                    </div>
                    {d.items.map((it) => {
                      if (it.kind === "note")
                        return (
                          <div key={it.id} className="mx-auto max-w-[85%] rounded-xl border border-dashed border-amber-400/70 bg-amber-50 px-3.5 py-2.5 text-sm shadow-xs dark:border-amber-800 dark:bg-amber-950/30">
                            <div className="mb-0.5 flex items-center gap-1.5 text-[11px] font-semibold text-amber-800 dark:text-amber-300">
                              <EyeOff className="size-3" /> Internal comment · {memberName(it.authorId)} · {clock(it.createdAt)}
                            </div>
                            <MentionText text={it.body ?? ""} members={members} me={me} />
                          </div>
                        );
                      const a = it.a;
                      const out = a.direction === "OUTBOUND";
                      const body = a.sensitive ? null : a.type === "CALL" ? (a.summary ?? null) : a.body;
                      const missed = a.type === "CALL" && /miss|no.?answer/i.test(a.callStatus ?? "");
                      const CallIcon = missed ? PhoneMissed : out ? PhoneOutgoing : PhoneIncoming;
                      const sms = a.type === "SMS" && !a.sensitive;
                      // In a group, say who sent each incoming text.
                      const sender = group && !out && a.fromAddress ? personLabel(a.fromAddress, people) : null;
                      return (
                        <div key={a.id} className={cn("flex items-end gap-2", out && "flex-row-reverse")}>
                          {!out && <Avatar name={sender ?? name} className="size-7 text-[10px]" />}
                          <div className={cn("flex max-w-[82%] min-w-0 flex-col gap-1", out ? "items-end" : "items-start")}>
                            {sender && <span className="px-1 text-[11px] font-semibold text-foreground/70">{sender}</span>}
                            <div
                              className={cn(
                                "max-w-full text-left text-sm shadow-xs",
                                sms
                                  ? cn("rounded-[1.15rem] px-3.5 py-2", out ? "rounded-br-md bg-primary text-primary-foreground" : "rounded-bl-md bg-card ring-1 ring-black/[0.06] dark:ring-white/10")
                                  : cn("rounded-2xl bg-card px-3.5 py-3 ring-1", out ? "rounded-br-md ring-primary/30" : "rounded-bl-md ring-black/[0.06] dark:ring-white/10"),
                              )}
                            >
                              {a.sensitive ? (
                                <span className="flex items-center gap-2 text-muted-foreground">
                                  <Lock className="size-4 shrink-0" />
                                  <span>
                                    AIRnyc — protected.{" "}
                                    <Link href={`/inbox?box=${out ? "sent" : "inbox"}&id=${a.id}`} className="text-primary underline">Open to reveal (logged)</Link>
                                  </span>
                                </span>
                              ) : a.type === "CALL" ? (
                                <div className="space-y-2">
                                  <div className="flex items-center gap-3">
                                    <span className={cn("flex size-9 shrink-0 items-center justify-center rounded-full", missed ? "bg-destructive/10 text-destructive" : "bg-primary/10 text-primary")}>
                                      <CallIcon className="size-4" />
                                    </span>
                                    <div className="min-w-0">
                                      <div className={cn("font-semibold", missed && "text-destructive")}>{missed ? "Missed call" : out ? "Outgoing call" : "Incoming call"}</div>
                                      <div className="text-xs text-muted-foreground">
                                        {a.durationSeconds ? `${Math.floor(a.durationSeconds / 60)}:${String(a.durationSeconds % 60).padStart(2, "0")} min` : missed ? "Not answered" : (a.callStatus ?? "completed")}
                                      </div>
                                    </div>
                                    {!missed && <Waveform className="ml-auto hidden h-5 w-24 shrink-0 text-primary/35 sm:block" />}
                                  </div>
                                  {body && <p className="border-t pt-2 text-muted-foreground">{body}</p>}
                                  {a.transcript && (
                                    <details>
                                      <summary className="cursor-pointer text-xs font-medium text-primary">View transcript</summary>
                                      <p className="mt-1 max-h-60 overflow-y-auto text-xs whitespace-pre-line">{a.transcript}</p>
                                    </details>
                                  )}
                                  {a.externalUrl && <a href={a.externalUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">Recording in Quo <ArrowUpRight className="size-3" /></a>}
                                </div>
                              ) : sms ? (
                                <div className="whitespace-pre-line break-words">{(body ?? "").trim() || "(no text)"}</div>
                              ) : (
                                <>
                                  <div className="mb-1.5 flex items-center gap-2 border-b pb-1.5">
                                    <span className={cn("flex size-6 shrink-0 items-center justify-center rounded-md", out ? "bg-primary text-primary-foreground" : "bg-primary/10 text-primary")}>
                                      <Mail className="size-3.5" />
                                    </span>
                                    <span className="min-w-0 flex-1 truncate font-semibold">{a.subject || "(no subject)"}</span>
                                  </div>
                                  <div className="line-clamp-[12] whitespace-pre-line break-words">{(body ?? "").split(/\n(?:>|On .{3,80} wrote:)/)[0].trim() || "(no text)"}</div>
                                  <Link href={`/inbox?box=${a.archivedAt ? "archived" : out ? "sent" : "inbox"}&id=${a.id}`} className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">Open full email <ArrowUpRight className="size-3" /></Link>
                                </>
                              )}
                            </div>
                            <div className="px-1 text-[11px] text-muted-foreground">
                              {out ? "ESS · " : ""}
                              {clock(a.occurredAt)}
                              {out && a.channelLine ? ` · ${p.lines.find((l) => l.lineKey === a.channelLine)?.label ?? a.channelLine}` : ""}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ))}
              </ScrollToNewest>

              {protectedConv ? (
                <p className="border-t p-3 text-sm text-muted-foreground">AIRnyc conversation: reply from the message itself so it stays sealed.</p>
              ) : group ? (
                (() => {
                  // A group reply goes to everyone, from the line the group is on. The server re-checks all of this.
                  const line = p.lines.find((l) => l.lineKey === last?.channelLine);
                  const dnc = group.filter((ph) => people[ph]?.doNotContact).map((ph) => personLabel(ph, people));
                  const why = dnc.length
                    ? `${dnc.join(", ")} ${dnc.length === 1 ? "is" : "are"} marked do-not-contact, so this group can't be texted.`
                    : group.length > 10
                      ? "This group has more than 10 people, which is more than Quo can text at once. Reply in the Quo app."
                      : !line
                        ? "Can't tell which of your lines this group is on. Reply in the Quo app."
                        : null;
                  return (
                    <>
                      {why && <p className="flex items-center gap-2 border-t bg-muted/40 px-4 py-2 text-xs text-muted-foreground"><Users aria-hidden className="size-3.5 shrink-0" /> {why} Internal comments below stay in the team.</p>}
                      <ConversationComposer
                        action={sendInConversationAction.bind(null, last!.id)}
                        initial={why ? "INTERNAL" : "SMS"}
                        sms={why || !line ? null : { to: "", lines: [line], group: group.map((ph) => personLabel(ph, people)) }}
                        email={null}
                        internal
                        members={members}
                        me={me}
                        context={{ jobId: last?.jobId }}
                      />
                    </>
                  );
                })()
              ) : last?.contactId && p.panel?.contact.doNotContact ? (
                <p className="border-t p-3 text-sm text-destructive">{name} is marked do-not-contact.</p>
              ) : (
                <ConversationComposer
                  action={sendInConversationAction.bind(null, last!.id)}
                  initial={initialChannel}
                  sms={p.channel === "phone" && phone && p.lines.length ? { to: phone, lines: p.lines, defaultLineId: smsLine?.id } : null}
                  email={p.channel === "email" && emailTo ? { to: emailTo, fromEmail: p.defaultFromEmail, subject: lastInboundEmail?.subject ? (/^re:/i.test(lastInboundEmail.subject) ? lastInboundEmail.subject : `Re: ${lastInboundEmail.subject}`) : "", inReplyTo: lastInboundEmail?.externalId ?? null } : null}
                  internal
                  members={members}
                  me={me}
                  context={{ contactId: selected.contactId, jobId: last?.jobId }}
                />
              )}
            </>
          )}
        </section>

        {/* ---------- client panel ---------- */}
        {selected && (
          <aside aria-label="Client" className="hidden min-h-0 overflow-y-auto border-l border-border/70 bg-muted/10 p-4 xl:block">
            {protectedConv ? (
              <p className="text-xs text-muted-foreground">AIRnyc member details stay in the AIRnyc case.</p>
            ) : group ? (
              <div>
                <h2 className="font-semibold">Group text</h2>
                <p className="text-xs text-muted-foreground">{group.length} people, plus your line</p>
                <ul className="mt-3 space-y-2">
                  {group.map((ph) => (
                    <li key={ph} className="flex items-center gap-2.5">
                      <Avatar name={personLabel(ph, people)} className="size-8 text-[10px]" />
                      <span className="min-w-0 text-sm">
                        {people[ph] ? <Link href={`/contacts/${people[ph].id}`} className="block truncate font-medium hover:underline">{people[ph].name}</Link> : <span className="block truncate font-medium">Not in CRM</span>}
                        <a href={`tel:${ph}`} className="block text-xs text-muted-foreground hover:underline">{formatPhone(ph)}</a>
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : p.panel ? (
              <ContactPanel data={p.panel} members={members} me={me} now={now} tags={p.rowTags[p.panel.contact.id] ?? []} allTags={p.allTags} />
            ) : (
              <UnknownSenderPanel name={null} email={emailTo} phone={phone} />
            )}
            {!protectedConv && last && <AddTaskForm activityId={last.id} members={members} me={me} />}
            <p className="mt-4 text-[11px] text-muted-foreground">Last message {fmtDate(selected.lastAt, true)}.</p>
          </aside>
        )}
      </div>
    </>
  );
}
