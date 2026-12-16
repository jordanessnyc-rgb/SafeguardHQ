import { Activity, BarChart3, Building2, CalendarClock, CalendarDays, CheckSquare, ClipboardList, ContactRound, Gavel, HeartPulse, Home, Inbox, Landmark, LayoutGrid, Megaphone, MessagesSquare, Receipt, Route, Siren, Sparkles, SquareKanban, Tags, type LucideIcon, Users, Workflow } from "lucide-react";

import { HIDDEN_PATHS } from "@/lib/features";

import type { NavCounts } from "@/lib/nav-counts";
export type { NavCounts };
type CountKey = keyof NavCounts;
export type NavItem = { href: string; label: string; icon: LucideIcon; ownerOnly?: boolean; aiOnly?: boolean; count?: CountKey; urgent?: boolean };

/** Three sidebar sections: Daily work, Workspaces, Tools. Owner-only items are marked per item. */
export const NAV_GROUPS: { label: string; ownerOnly?: boolean; secondary?: boolean; items: NavItem[] }[] = [
  { label: "Daily work", items: [
    { href: "/", label: "Today", icon: Home },
    { href: "/jobs", label: "Jobs", icon: ClipboardList },
    { href: "/properties", label: "Clients & properties", icon: Building2 },
    { href: "/inbox", label: "Messages", icon: Inbox, count: "inbox", urgent: true },
    { href: "/team-chat", label: "Team chat", icon: MessagesSquare, count: "chat" },
    { href: "/schedule", label: "Calendar", icon: CalendarDays },
  ] },
  { label: "Workspaces", items: [
    { href: "/boards", label: "Boards", icon: SquareKanban },
    { href: "/board", label: "Team to-dos", icon: LayoutGrid },
    { href: "/outreach", label: "Violation outreach", icon: Siren },
    { href: "/tags", label: "Tags", icon: Tags },
    { href: "/automations", label: "Automations", icon: Workflow },
    { href: "/airnyc", label: "AIRnyc cases", icon: HeartPulse },
    { href: "/bids", label: "Government bids", icon: Gavel },
  ] },
  { label: "Tools", items: [
    { href: "/tasks", label: "All tasks", icon: CheckSquare, count: "tasks" },
    { href: "/route", label: "Daily route", icon: Route },
    { href: "/compliance", label: "Compliance", icon: CalendarClock },
    { href: "/contacts", label: "People", icon: Users },
    { href: "/organizations", label: "Companies", icon: Landmark },
    { href: "/campaigns", label: "Campaigns", icon: Megaphone },
    { href: "/search", label: "Ask the CRM", icon: Sparkles, aiOnly: true },
    { href: "/invoices", label: "Invoices", icon: Receipt, ownerOnly: true },
    { href: "/reports", label: "Business analytics", icon: BarChart3, ownerOnly: true },
    { href: "/quo-contacts", label: "Quo contacts check", icon: ContactRound, ownerOnly: true },
    { href: "/admin", label: "System health", icon: Activity, ownerOnly: true },
  ] },
];

const ALL_NEW_ITEMS = [
  { href: "/jobs/new", label: "New job" },
  { href: "/properties/new", label: "New property" },
  { href: "/contacts/new", label: "New contact" },
  { href: "/organizations/new", label: "New organization" },
  { href: "/airnyc/new", label: "New AIRnyc case" },
  { href: "/bids/new", label: "New bid" },
];

/** The "+ New" menu, without features that are switched off (lib/features.ts). */
export const NEW_ITEMS = ALL_NEW_ITEMS.filter((i) => !HIDDEN_PATHS.includes(i.href));

/** What this person sees: owner-only items for the owner; AI-only pages only while AI is configured. */
export const groupsFor = (isOwner: boolean, ai: boolean) =>
  NAV_GROUPS.filter((g) => isOwner || !g.ownerOnly)
    .map((g) => ({ ...g, items: g.items.filter((i) => (isOwner || !i.ownerOnly) && (ai || !i.aiOnly) && !HIDDEN_PATHS.includes(i.href)) }))
    .filter((g) => g.items.length > 0);
