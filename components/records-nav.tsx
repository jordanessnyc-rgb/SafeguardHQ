"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";

const RECORDS = [
  { href: "/properties", label: "Properties" },
  { href: "/contacts", label: "People" },
  { href: "/organizations", label: "Companies" },
];

/** Breadcrumb for Clients & properties: where you are, plus the sibling lists one click away. */
export function RecordsNav() {
  const path = usePathname();
  const current = RECORDS.find(({ href }) => path === href || path.startsWith(`${href}/`)) ?? RECORDS[0];
  const onList = path === current.href;
  return (
    <nav aria-label="Breadcrumb" className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-sm">
      <ol className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
        <li><Link href="/properties" className="hover:text-foreground hover:underline">Clients &amp; properties</Link></li>
        <li aria-hidden><ChevronRight className="size-3.5" /></li>
        <li>
          {onList
            ? <span aria-current="page" className="font-medium text-foreground">{current.label}</span>
            : <Link href={current.href} className="hover:text-foreground hover:underline">{current.label}</Link>}
        </li>
        {!onList && (
          <>
            <li aria-hidden><ChevronRight className="size-3.5" /></li>
            <li aria-current="page" className="font-medium text-foreground">Details</li>
          </>
        )}
      </ol>
      <ul className="flex items-center gap-3" aria-label="Also in Clients & properties">
        {RECORDS.filter((r) => r !== current).map(({ href, label }) => (
          <li key={href}><Link href={href} className={cn("text-primary hover:underline")}>{label}</Link></li>
        ))}
      </ul>
    </nav>
  );
}
