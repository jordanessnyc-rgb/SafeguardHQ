"use client";

import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

/**
 * A Today-page summary box: title, count and a one-line preview. Clicking it opens the full list in
 * a dialog. The list itself (`children`) is rendered on the server, so its links and Done forms work
 * as before; after a Done the page refreshes and the open dialog shows the shorter list.
 */
export function DashboardBox({
  title,
  icon,
  count,
  countLabel,
  preview,
  description,
  tone = "default",
  progress,
  variant = "tile",
  children,
}: {
  title: string;
  /** A small icon shown in a tinted tile beside the title. */
  icon?: ReactNode;
  count: number;
  /** Replaces the big number's caption, e.g. "3 of 8 done". */
  countLabel?: string;
  preview?: string | null;
  description?: string;
  tone?: "default" | "primary" | "warn";
  /** "row": a slim line in a list instead of a tile. */
  variant?: "tile" | "row";
  /** 0–1: draws a progress bar (setup checklist). */
  progress?: number;
  children: ReactNode;
}) {
  const empty = count === 0;
  const warn = tone === "warn" && !empty;
  const box = (
    <>
      <span className="flex items-center gap-2.5">
        {icon && (
          <span aria-hidden className={cn("flex size-8 shrink-0 items-center justify-center rounded-lg [&_svg]:size-4", empty ? "bg-muted text-muted-foreground" : warn ? "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300" : "bg-primary/10 text-primary")}>
            {icon}
          </span>
        )}
        <span className="min-w-0 flex-1 text-sm leading-tight font-medium">{title}</span>
        {!empty && <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" aria-hidden />}
      </span>
      <span className={cn("block text-3xl leading-9 font-semibold tracking-tight tabular-nums", warn && "text-amber-700 dark:text-amber-400", empty && "text-muted-foreground")}>
        {count}
      </span>
      {progress !== undefined && (
        <span className="block h-1.5 rounded-full bg-muted" aria-hidden>
          <span className="block h-1.5 rounded-full bg-primary" style={{ width: `${Math.round(progress * 100)}%` }} />
        </span>
      )}
      <span className="block truncate text-xs text-muted-foreground">{empty ? "All clear" : (countLabel ?? preview ?? "Click to see all")}</span>
    </>
  );
  const base = "group flex min-h-32 flex-col gap-1.5 rounded-2xl bg-card p-4 text-left shadow-card ring-1 ring-black/[0.05] dark:ring-white/10";

  const row = (
    <>
      {icon && (
        <span aria-hidden className={cn("flex size-10 shrink-0 items-center justify-center rounded-xl [&_svg]:size-[18px]", empty ? "bg-muted text-muted-foreground" : warn ? "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300" : "bg-primary/10 text-primary")}>
          {icon}
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className={cn("block truncate text-sm font-medium", empty && "text-muted-foreground")}>{title}</span>
        <span className="block truncate text-xs text-muted-foreground">{empty ? "All clear" : (countLabel ?? preview ?? "Click to see all")}</span>
        {progress !== undefined && (
          <span className="mt-1.5 block h-1 rounded-full bg-muted" aria-hidden>
            <span className="block h-1 rounded-full bg-primary" style={{ width: `${Math.round(progress * 100)}%` }} />
          </span>
        )}
      </span>
      <span className={cn("min-w-7 shrink-0 rounded-full px-2 text-center text-sm leading-7 font-semibold tabular-nums", empty ? "text-muted-foreground" : warn ? "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200" : "bg-muted text-foreground")}>{count}</span>
      <ChevronRight className={cn("size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5", empty && "invisible")} aria-hidden />
    </>
  );
  const rowBase = "group flex w-full min-w-0 items-center gap-3 rounded-2xl px-2.5 py-2.5 text-left";
  if (variant === "row" && empty) return <div className={rowBase}>{row}</div>;
  if (empty) return <div className={cn(base, "bg-card/60 shadow-none")}>{box}</div>;

  return (
    <Dialog>
      <DialogTrigger
        className={cn(
          variant === "row" ? cn(rowBase, "cursor-pointer transition-colors hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none") : base,
          variant === "tile" &&
          "cursor-pointer transition-all hover:-translate-y-0.5 hover:shadow-raised hover:ring-primary/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
          variant === "tile" && tone === "primary" && "bg-sidebar-accent/50 ring-primary/30",
          variant === "tile" && tone === "warn" && "ring-amber-300 dark:ring-amber-800",
        )}
        aria-label={`${title}: ${count}. Show all`}
      >
        {variant === "row" ? row : box}
      </DialogTrigger>
      <DialogContent className="max-h-[85vh] gap-0 overflow-hidden p-0 sm:max-w-xl">
        <DialogHeader className="border-b p-4 pr-12">
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        <div className="max-h-[calc(85vh-5rem)] overflow-y-auto">{children}</div>
      </DialogContent>
    </Dialog>
  );
}
