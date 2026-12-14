"use client";

import { useEffect, useRef, useState } from "react";
import { CheckCheck, EyeOff, Mail, MailOpen, MessageSquare, Reply, Send, Star, StarOff } from "lucide-react";
import { ActionForm, SubmitButton } from "@/components/forms";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import type { ActionState } from "@/lib/actions";
import { formatPhone } from "@/lib/phone";
import type { Member } from "@/lib/team/mentions";
import { cn } from "@/lib/utils";

const BULK = [
  { op: "read", label: "Mark as read", icon: MailOpen },
  { op: "unread", label: "Mark as unread", icon: Mail },
  { op: "star", label: "Star", icon: Star },
  { op: "unstar", label: "Unstar", icon: StarOff },
  { op: "needs_reply", label: "Needs reply", icon: Reply },
  { op: "no_reply", label: "No reply needed", icon: CheckCheck },
] as const;

/**
 * The bar above the conversation list: "Select all", and once rows are ticked, what to do with them
 * (read / unread, star / unstar, Needs reply / No reply needed). Each button submits the list's form.
 */
export function BulkBar() {
  const bar = useRef<HTMLDivElement>(null);
  const all = useRef<HTMLInputElement>(null);
  const [picked, setPicked] = useState(0);
  useEffect(() => {
    const form = bar.current?.closest("form");
    if (!form) return;
    const boxes = () => [...form.querySelectorAll<HTMLInputElement>('input[name="key"]')];
    const sync = () => {
      const b = boxes();
      const n = b.filter((x) => x.checked).length;
      setPicked(n);
      if (all.current) {
        all.current.checked = n > 0 && n === b.length;
        all.current.indeterminate = n > 0 && n < b.length;
      }
    };
    sync();
    // After an action the form is reset (all unticked), which fires no "change".
    const reset = () => setTimeout(sync);
    form.addEventListener("change", sync);
    form.addEventListener("reset", reset);
    return () => (form.removeEventListener("change", sync), form.removeEventListener("reset", reset));
  }, []);
  return (
    <div ref={bar} className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b px-3 py-1.5">
      <label className="flex items-center gap-2 text-xs text-muted-foreground">
        <input
          ref={all}
          type="checkbox"
          className="size-3.5 accent-primary"
          onChange={(e) => {
            const on = e.currentTarget.checked;
            e.currentTarget.form?.querySelectorAll<HTMLInputElement>('input[name="key"]').forEach((b) => (b.checked = on));
          }}
        />
        {picked ? `${picked} selected` : "Select all"}
      </label>
      {picked > 0 && (
        <div className="ml-auto flex flex-wrap items-center gap-0.5">
          {BULK.map(({ op, label, icon: Icon }) => (
            <button
              key={op}
              type="submit"
              name="op"
              value={op}
              title={label}
              aria-label={`${label} (${picked} selected)`}
              className="flex h-7 items-center gap-1 rounded-md px-1.5 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <Icon className="size-3.5" aria-hidden />
              <span className="hidden xl:inline">{label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export type Channel = "SMS" | "EMAIL" | "INTERNAL";
const META: Record<Channel, { label: string; icon: typeof Mail }> = {
  SMS: { label: "Text", icon: MessageSquare },
  EMAIL: { label: "Email", icon: Mail },
  INTERNAL: { label: "Internal comment", icon: EyeOff },
};

/**
 * The conversation's one-line message bar with a channel picker (SMS / Email / Internal comment).
 * SMS and Email are sent straight away by the person typing; an internal comment stays in the team.
 */
export function ConversationComposer({
  action,
  initial,
  sms,
  email,
  internal,
  members,
  me,
  context,
}: {
  action: (prev: ActionState, form: FormData) => Promise<ActionState>;
  initial: Channel;
  /** `group`: the names of everyone in a group text. The reply then goes to all of them, from the group's own line. */
  sms: { to: string; lines: { id: string; label: string }[]; defaultLineId?: string; group?: string[] } | null;
  email: { to: string; fromEmail: string; subject: string; inReplyTo: string | null } | null;
  internal: boolean;
  members: Member[];
  me: string;
  context: { contactId?: string | null; jobId?: string | null };
}) {
  const available = (["SMS", "EMAIL", "INTERNAL"] as Channel[]).filter((c) => (c === "SMS" ? sms : c === "EMAIL" ? email : internal));
  const [channel, setChannel] = useState<Channel>(available.includes(initial) ? initial : (available[0] ?? "INTERNAL"));
  const box = useRef<HTMLTextAreaElement>(null);
  if (!available.length) return <p className="p-3 text-sm text-muted-foreground">No phone or email on file to reply to.</p>;
  const others = members.filter((m) => m.id !== me);

  return (
    <ActionForm
      action={action}
      className={cn("space-y-2 border-t bg-card p-3", channel === "INTERNAL" && "bg-amber-50/60 dark:bg-amber-950/20")}
      onSuccess={() => {
        if (box.current) box.current.value = "";
      }}
    >
      <input type="hidden" name="channel" value={channel} />
      <div role="tablist" aria-label="Reply as" className="flex items-center gap-1">
        {available.map((c) => {
          const I = META[c].icon;
          const on = channel === c;
          return (
            <button key={c} type="button" role="tab" aria-selected={on} onClick={() => (setChannel(c), box.current?.focus())} className={cn("flex h-7 items-center gap-1.5 rounded-full px-3 text-xs font-medium transition-colors", on ? (c === "INTERNAL" ? "bg-amber-200/80 text-amber-950 dark:bg-amber-900 dark:text-amber-100" : "bg-primary/10 text-primary") : "text-muted-foreground hover:bg-muted hover:text-foreground")}>
              <I className="size-3.5" aria-hidden />
              {META[c].label}
            </button>
          );
        })}
      </div>
      {context.contactId && <input type="hidden" name="contactId" value={context.contactId} />}
      {context.jobId && <input type="hidden" name="jobId" value={context.jobId} />}
      {channel === "SMS" && sms && (sms.group ? <input type="hidden" name="group" value="1" /> : <input type="hidden" name="to" value={sms.to} />)}
      {channel === "EMAIL" && email && (
        <>
          <input type="hidden" name="to" value={email.to} />
          <input type="hidden" name="fromEmail" value={email.fromEmail} />
          {email.inReplyTo && <input type="hidden" name="inReplyTo" value={email.inReplyTo} />}
          <Input name="subject" defaultValue={email.subject} maxLength={300} placeholder="Subject" aria-label="Subject" className="h-8 text-sm" />
        </>
      )}
      {channel === "SMS" && sms && sms.lines.length > 1 && (
        <NativeSelect name="fromLineId" defaultValue={sms.defaultLineId ?? sms.lines[0].id} aria-label="Send from line" className="h-8 w-auto text-xs">
          {sms.lines.map((l) => <option key={l.id} value={l.id}>From {l.label}</option>)}
        </NativeSelect>
      )}
      {channel === "SMS" && sms && sms.lines.length === 1 && <input type="hidden" name="fromLineId" value={sms.lines[0].id} />}
      <div className={cn("flex items-end gap-2 rounded-2xl border bg-card p-1.5 pl-3 shadow-xs focus-within:ring-3", channel === "INTERNAL" ? "border-amber-300 focus-within:ring-amber-200/60 dark:border-amber-800" : "focus-within:border-primary/50 focus-within:ring-primary/10")}>
        <textarea
          ref={box}
          name="body"
          rows={1}
          required
          maxLength={channel === "SMS" ? 1600 : 20000}
          placeholder={channel === "INTERNAL" ? "Write an internal comment… only your team sees it" : channel === "SMS" ? (sms?.group ? "Type a text to the whole group…" : "Type a text…") : "Type an email…"}
          aria-label="Message"
          className="max-h-40 min-h-8 flex-1 resize-none bg-transparent px-1 py-1.5 text-sm outline-none field-sizing-content"
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }
          }}
        />
        <SubmitButton size="sm" className="h-8 rounded-xl">
          <Send /> {channel === "INTERNAL" ? "Add" : channel === "SMS" && sms?.group ? "Send to all" : "Send"}
        </SubmitButton>
      </div>
      <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
        {channel === "INTERNAL" ? (
          <>
            <span>Only your team sees this. Mention:</span>
            {others.map((m) => (
              <button key={m.id} type="button" onClick={() => box.current && (box.current.setRangeText(`@${m.name} `, box.current.selectionStart ?? box.current.value.length, box.current.selectionEnd ?? box.current.value.length, "end"), box.current.focus())} className="rounded-full bg-card px-2 py-0.5 ring-1 ring-black/[0.08] hover:text-primary dark:ring-white/10">
                @{m.name}
              </button>
            ))}
          </>
        ) : (
          <span>
            {channel === "SMS" ? (sms?.group ? <strong className="font-semibold text-foreground">Texting everyone in this group ({sms.group.length}): {sms.group.join(", ")}</strong> : `Texting ${formatPhone(sms?.to ?? "")}`) : `Emailing ${email?.to}`} · Ctrl/⌘ + Enter to send. Needs a template or drafts? Use <a href="/outbox" className="underline">Drafts &amp; approvals</a>.
          </span>
        )}
      </div>
    </ActionForm>
  );
}
