"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export function BoardNavLink({ href, children }: { href: string; children: ReactNode }) {
  const active = usePathname() === href;
  return (
    <Link href={href} aria-current={active ? "page" : undefined} className={cn("flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-muted", active && "bg-primary/10 font-semibold text-primary")}>
      {children}
    </Link>
  );
}
