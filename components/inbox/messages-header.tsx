import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import { MessagesSquare } from "lucide-react";
import type { ReactNode } from "react";
import { ChannelSwitch } from "@/components/inbox/channel-switch";
import { HeroArt } from "@/components/inbox/art";
import { QueueTabs, type MessageBox } from "@/components/review-queue";
import type { MsgChannel } from "@/lib/inbox/channel";

export type HeaderStat = { label: string; value: number; href: string; icon: LucideIcon; /** Highlight when above zero. */ hot?: boolean };

/**
 * The top of every Messages screen: a green band with the at-a-glance counts and the New button, then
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
      <header className="relative mb-3 overflow-hidden rounded-2xl bg-linear-to-br from-[#0d4423] via-[#146432] to-[#3f7a34] text-white shadow-raised">
        <HeroArt className="pointer-events-none absolute inset-y-0 right-0 h-full w-full" />
        <div className="relative flex flex-wrap items-center gap-x-5 gap-y-3 px-4 py-3.5 sm:px-5">
          <div className="flex min-w-0 flex-1 basis-64 items-center gap-3">
            <span aria-hidden className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-white/15 ring-1 ring-white/20">
              <MessagesSquare className="size-5.5" />
            </span>
            <div className="min-w-0">
              <h1 className="text-xl leading-tight font-semibold tracking-tight">Messages</h1>
              <p className="mt-0.5 line-clamp-1 max-w-xl sm:line-clamp-2 text-[13px] leading-snug text-white/75">{description}</p>
            </div>
            <div className="ml-auto shrink-0 sm:hidden">{action}</div>
          </div>
          <div className="grid w-full auto-cols-fr grid-flow-col gap-2 sm:w-auto">
            {stats.map(({ label, value, href, icon: Icon, hot }) => (
              <Link key={label} href={href} className="group min-w-0 rounded-xl bg-white/10 px-2 py-1.5 sm:px-3 ring-1 ring-white/15 backdrop-blur-sm transition-colors hover:bg-white/20 sm:min-w-24">
                <span className="flex items-center gap-1.5 text-[10px] font-medium whitespace-nowrap text-white/75 sm:text-[11px]">
                  <Icon className="hidden size-3.5 shrink-0 sm:block" aria-hidden />
                  <span className="truncate">{label}</span>
                </span>
                <span className="flex items-center gap-1.5 text-xl leading-7 font-semibold tabular-nums">
                  {value > 999 ? "999+" : value}
                  {hot && value > 0 && <span aria-hidden className="size-2 rounded-full bg-amber-300 shadow-[0_0_0_3px_rgb(252_211_77/0.25)]" />}
                </span>
              </Link>
            ))}
          </div>
          <div className="hidden shrink-0 sm:block">{action}</div>
        </div>
      </header>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <ChannelSwitch active={channel} unread={channelUnread} hrefFor={channelHref} />
        <QueueTabs active={active} toFile={toFile} toApprove={toApprove} channel={channel} />
      </div>
    </>
  );
}
