/** Contact types and their labels (safe for client components; the SQL is in ./kind). */
export const CONTACT_KINDS = ["CLIENT", "LEAD", "PAST_CLIENT", "PARTNER", "VENDOR", "OTHER"] as const;
export type ContactKind = (typeof CONTACT_KINDS)[number];
export const KIND_LABEL: Record<ContactKind, string> = { CLIENT: "Client", LEAD: "Lead", PAST_CLIENT: "Past client", PARTNER: "Partner", VENDOR: "Vendor / sub", OTHER: "Other" };
export const KIND_PLURAL: Record<ContactKind, string> = { CLIENT: "Clients", LEAD: "Leads", PAST_CLIENT: "Past clients", PARTNER: "Partners", VENDOR: "Vendors & subs", OTHER: "Other" };
export const KIND_STYLE: Record<ContactKind, string> = {
  CLIENT: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300",
  LEAD: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
  PAST_CLIENT: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300",
  PARTNER: "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300",
  VENDOR: "bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-300",
  OTHER: "bg-muted text-muted-foreground",
};
export const isContactKind = (v: unknown): v is ContactKind => typeof v === "string" && (CONTACT_KINDS as readonly string[]).includes(v);
