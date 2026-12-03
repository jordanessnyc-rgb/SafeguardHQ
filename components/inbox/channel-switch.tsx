import Link from "next/link";
import { Mail, Phone } from "lucide-react";
import { CHANNEL_LABEL, CHANNELS, type MsgChannel } from "@/lib/inbox/channel";
import { cn } from "@/lib/utils";

const ICON = { email: Mail, phone: Phone };

/**
 * The big Email | Phone & texts switch at the top of Messages. Each side is its own mailbox: its own
 * conversations, boxes, drafts and unread count. `hrefFor` keeps you in the same box when you switch.
 */
export function ChannelSwitch({ active, unread, hrefFor }: { active: MsgChannel; unread: Record<MsgChannel, number>; hrefFor: (ch: MsgChannel) => string }) {
  return (
    <nav aria-label="Email or phone" className="mb-4 grid grid-cols-2 gap-2 sm:inline-grid sm:w-auto">
      {CHANNELS.map((ch) => {
        const Icon = ICON[ch];
        const on = ch === active;
        const n = unread[ch];
        return (
          <Link
            key={ch}
            href={hrefFor(ch)}
            aria-current={on ? "page" : undefined}
            aria-label={n ? `${CHANNEL_LABEL[ch]}, ${n} unread` : CHANNEL_LABEL[ch]}
            className={cn(
              "flex h-11 items-center justify-center gap-1.5 rounded-xl border px-2 text-sm font-semibold whitespace-nowrap transition-colors sm:min-w-44 sm:gap-2 sm:px-5",
              on ? "border-primary bg-primary text-primary-foreground shadow-card" : "bg-card text-foreground hover:border-primary/50",
            )}
          >
            <Icon className="size-4" aria-hidden />
            {CHANNEL_LABEL[ch]}
            {n > 0 && (
              <span className={cn("rounded-full px-1.5 text-xs leading-5 tabular-nums", on ? "bg-primary-foreground text-primary" : "bg-primary text-primary-foreground")}>{n > 999 ? "999+" : n}</span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}
