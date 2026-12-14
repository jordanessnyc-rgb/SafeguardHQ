import Link from "next/link";
import { and, count, desc, eq, inArray } from "drizzle-orm";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ActionForm, SubmitButton } from "@/components/forms";
import { FolderInput, MailOpen, PenLine } from "lucide-react";
import { EmptyState } from "@/components/page-header";
import { requireStaff } from "@/lib/auth/session";
import { schema as s } from "@/lib/db";
import { fmtDate, personName, titleCase } from "@/lib/labels";
import { formatPhone } from "@/lib/phone";
import { QueueKeyboard } from "@/components/review-queue";
import { inboxReviewWhere } from "@/lib/queues";
import { MessagesHeader } from "@/components/inbox/messages-header";
import { CHANNEL_TYPES, isChannel, type MsgChannel } from "@/lib/inbox/channel";
import { unreadByChannel } from "@/lib/team/conversations";
import { approveAndSend, discardMessage } from "../comms/actions";

export const metadata = { title: "Messages · Drafts & approvals" };

/** CLAUDE.md rule 6: nothing goes to a client until someone approves it here (unless auto-send is on). */
export default async function OutboxPage({ searchParams }: PageProps<"/outbox">) {
  const user = await requireStaff();
  const sp = await searchParams;
  // Drafts are split like the rest of Messages: emails, or texts from the phone system.
  const ch: MsgChannel = isChannel(sp.ch) ? sp.ch : "email";
  const ofChannel = eq(s.outboundMessages.channel, ch === "phone" ? "SMS" : "EMAIL");
  const { pending, recent, toFile, channelUnread } = await user.db(async (tx) => {
    const cols = { m: s.outboundMessages, contact: { firstName: s.contacts.firstName, lastName: s.contacts.lastName, id: s.contacts.id }, jobNumber: s.jobs.jobNumber, jobId: s.jobs.id, line: s.phoneLines.label };
    const q = () =>
      tx
        .select(cols)
        .from(s.outboundMessages)
        .leftJoin(s.contacts, eq(s.contacts.id, s.outboundMessages.contactId))
        .leftJoin(s.jobs, eq(s.jobs.id, s.outboundMessages.jobId))
        .leftJoin(s.phoneLines, eq(s.phoneLines.id, s.outboundMessages.fromLineId));
    return {
      pending: await q().where(and(inArray(s.outboundMessages.status, ["DRAFT", "FAILED", "APPROVED", "SENDING"]), ofChannel)).orderBy(desc(s.outboundMessages.createdAt)),
      recent: await q().where(and(inArray(s.outboundMessages.status, ["SENT", "DISCARDED"]), ofChannel)).orderBy(desc(s.outboundMessages.updatedAt)).limit(30),
      toFile: (await tx.select({ n: count() }).from(s.activities).where(and(inboxReviewWhere, inArray(s.activities.type, [...CHANNEL_TYPES[ch]]))))[0].n,
      channelUnread: await unreadByChannel(tx, user.id),
    };
  });

  const toApprove = pending.filter((p) => p.m.status === "DRAFT" || p.m.status === "FAILED").length;
  return (
    <>
      <MessagesHeader
        channel={ch}
        active="outbox"
        description={`Review saved ${ch === "phone" ? "text" : "email"} drafts and failed sends. Approve & send delivers the message; Discard removes it from this queue.`}
        stats={[
          { label: "Unread", value: channelUnread[ch], href: `/inbox?${ch === "phone" ? "ch=phone&" : ""}tab=unread`, icon: MailOpen, hot: true },
          { label: "To file", value: toFile, href: `/inbox?${ch === "phone" ? "ch=phone&" : ""}box=review`, icon: FolderInput },
          { label: "To approve", value: toApprove, href: `/outbox${ch === "phone" ? "?ch=phone" : ""}`, icon: PenLine },
        ]}
        toFile={toFile}
        toApprove={toApprove}
        channelUnread={channelUnread}
        channelHref={(c) => (c === "phone" ? "/outbox?ch=phone" : "/outbox")}
      />
      {pending.length === 0 ? (
        <EmptyState>{ch === "phone" ? "No texts waiting for approval." : "No emails waiting for approval."}</EmptyState>
      ) : (
        <div className="space-y-3">
          {pending.map(({ m, contact, jobNumber, jobId, line }) => (
            <Card key={m.id} data-queue-item tabIndex={-1} className="outline-none focus:ring-2 focus:ring-primary/40">
              <CardContent className="space-y-2">
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <Badge variant={m.status === "FAILED" ? "destructive" : "secondary"}>{titleCase(m.status)}</Badge>
                  <Badge variant="outline">{m.channel === "SMS" ? "Text" : "Email"}</Badge>
                  <span>{titleCase(m.source)}</span>
                  <span>· to {m.groupKey ? `a group of ${m.toAddress.split(",").length} (${m.toAddress.split(",").map((n) => formatPhone(n.trim())).join(", ")})` : m.channel === "SMS" ? formatPhone(m.toAddress) : m.toAddress}</span>
                  {contact?.id && <Link className="hover:underline" href={`/contacts/${contact.id}`}>({personName(contact)})</Link>}
                  {jobNumber && <Link className="font-mono hover:underline" href={`/jobs/${jobId}`}>{jobNumber}</Link>}
                  {line && <span>· from {line}</span>}
                  {m.fromEmail && <span>· from {m.fromEmail}</span>}
                  <span>· {fmtDate(m.createdAt, true)}</span>
                  {m.containsPricing && <Badge variant="outline">$ owner only</Badge>}
                </div>
                {m.error && <p className="text-sm text-destructive">Last attempt failed: {m.error}</p>}
                {m.status === "DRAFT" || m.status === "FAILED" ? (
                  <ActionForm action={approveAndSend.bind(null, m.id)} className="space-y-2">
                    <div data-approve className="contents" />
                    {m.channel === "EMAIL" && <Input name="subject" defaultValue={m.subject ?? ""} aria-label="Subject" />}
                    <Textarea name="body" defaultValue={m.body} rows={m.channel === "SMS" ? 3 : 8} aria-label="Message" />
                    <div className="flex flex-wrap items-center gap-2">
                      <SubmitButton size="sm">{m.status === "FAILED" ? "Retry send" : "Approve & send"}</SubmitButton>
                      <Button size="sm" variant="ghost" type="submit" formAction={discardMessage.bind(null, m.id)} formNoValidate>
                        Discard
                      </Button>
                      <span className="ml-auto hidden text-xs text-muted-foreground md:inline">⌘/Ctrl + Enter to approve</span>
                    </div>
                  </ActionForm>
                ) : (
                  <p className="text-sm whitespace-pre-line">{m.body}</p>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
      {pending.length > 0 && (
        <QueueKeyboard
          hints={[
            { key: "J", label: "next" },
            { key: "K", label: "previous" },
            { key: "/", label: "edit message" },
            { key: "⌘↵", label: "approve & send" },
          ]}
        />
      )}
      <h2 className="mt-8 mb-2 font-semibold">Recently sent or discarded</h2>
      {recent.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing yet.</p>
      ) : (
        <ul className="divide-y rounded-lg border text-sm">
          {recent.map(({ m, contact }) => (
            <li key={m.id} className="flex flex-wrap justify-between gap-2 p-2">
              <span className="min-w-0 truncate">
                <Badge variant="outline">{m.channel === "SMS" ? "Text" : "Email"}</Badge> {m.groupKey ? `Group of ${m.toAddress.split(",").length}` : contact ? personName(contact) : m.toAddress} — {m.subject || m.body.slice(0, 80)}
              </span>
              <span className="text-xs text-muted-foreground">
                {titleCase(m.status)} {fmtDate(m.sentAt ?? m.updatedAt, true)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
