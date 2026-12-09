import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import { MessagesSquare } from "lucide-react";
import type { ReactNode } from "react";
import { ChannelSwitch } from "@/components/inbox/channel-switch";
import { QueueTabs, type MessageBox } from "@/components/review-queue";
import type { MsgChannel } from "@/lib/inbox/channel";
import { cn } from "@/lib/utils";

export type HeaderStat = { label: string; value: number; href: string; icon: LucideIcon; /** Highlight when above zero. */ hot?: boolean };

/**
 * The top of every Messages screen: a dark summary card with the New button beside the at-a-glance count cards (the same look as Today), then
 * one row with the Email | Phone & texts switch and the folders.
 */
export function MessagesHeader({
  channel,
  active,
  description,
  stats,
  action,
  toFile,
  toApprove,
  channelUnread,
  channelHref,
}: {
  channel: MsgChannel;
  active: MessageBox;
  description: string;
  stats: HeaderStat[];
  action?: ReactNode;
  toFile: number;
  toApprove: number;
  channelUnread: Record<MsgChannel, number>;
  channelHref: (ch: MsgChannel) => string;
}) {
  return (
    <>
      <header className="mb-3 grid grid-cols-4 gap-2 sm:gap-3 lg:flex lg:items-stretch">
        {/* The dark summary card, as on Today. */}
        <div className="relative col-span-4 flex min-w-0 items-center gap-3 overflow-hidden rounded-3xl bg-[#0c1f14] px-4 py-3.5 text-white shadow-raised sm:px-5 lg:flex-1">
          <div aria-hidden className="pointer-events-none absolute -top-20 -right-10 size-56 rounded-full bg-[#2f9e57] opacity-40 blur-3xl" />
          <div aria-hidden className="pointer-events-none absolute -bottom-24 left-10 size-48 rounded-full bg-[#50823C] opacity-25 blur-3xl" />
          <span aria-hidden className="relative flex size-11 shrink-0 items-center justify-center rounded-2xl bg-white/10 ring-1 ring-white/10">
            <MessagesSquare className="size-5" />
          </span>
          <div className="relative min-w-0 flex-1">
            <h1 className="text-xl leading-tight font-semibold tracking-tight">Messages</h1>
            <p className="mt-0.5 line-clamp-1 text-[13px] leading-snug text-white/65 xl:line-clamp-2">{description}</p>
          </div>
          {action && <div className="relative shrink-0">{action}</div>}
        </div>
        {stats.map(({ label, value, href, icon: Icon, hot }) => (
          <Link key={label} href={href} className={cn("group flex min-w-0 flex-col justify-between gap-1 rounded-3xl bg-card px-2.5 py-2.5 shadow-card ring-1 ring-black/[0.04] transition-all hover:-translate-y-0.5 hover:shadow-raised sm:px-4 sm:py-3 lg:w-32 xl:w-36 dark:ring-white/10", stats.length === 3 && "last:col-span-2")}>
            <span className="flex items-center justify-between gap-1">
              <span className="truncate text-[10px] tracking-tight text-muted-foreground sm:text-xs sm:tracking-normal">{label}</span>
              <span aria-hidden className="hidden size-6 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground transition-colors group-hover:bg-primary group-hover:text-primary-foreground sm:flex"><Icon className="size-3.5" /></span>
            </span>
            <span className="flex items-center gap-1.5 text-2xl leading-none font-semibold tracking-tight tabular-nums">
              {value > 999 ? "999+" : value}
              {hot && value > 0 && <span aria-hidden className="size-2 rounded-full bg-amber-400 shadow-[0_0_0_3px_rgb(251_191_36/0.25)]" />}
            </span>
          </Link>
        ))}
      </header>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <ChannelSwitch active={channel} unread={channelUnread} hrefFor={channelHref} />
        <QueueTabs active={active} toFile={toFile} toApprove={toApprove} channel={channel} />
      </div>
    </>
  );
}
