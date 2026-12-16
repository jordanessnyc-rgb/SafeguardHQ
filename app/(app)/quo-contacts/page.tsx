import Link from "next/link";
import { Suspense } from "react";
import { isNull } from "drizzle-orm";
import { AlertTriangle, CheckCircle2, Copy, PhoneOff, UserRoundPlus, UserRoundX, Users } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { EmptyState, PageHeader } from "@/components/page-header";
import { requireOwner } from "@/lib/auth/session";
import { schema as s } from "@/lib/db";
import { QuoApiError, quoFromEnv } from "@/lib/integrations/quo";
import { formatPhone } from "@/lib/phone";
import { checkContacts, reportCsv, type QuoRow } from "@/lib/quo/contacts-check";
import { nyDate } from "@/lib/time";
import { DownloadCsv } from "./download";

export const metadata = { title: "Quo contacts check" };
// Reading a large contact list takes a while (50 per request).
export const maxDuration = 60;

const SHOW = 200;
const phones = (list: string[]) => list.map((p) => (p.startsWith("+") ? formatPhone(p) : p)).join(", ") || "—";

function Section({ id, icon: Icon, title, count, what, children }: { id: string; icon: LucideIcon; title: string; count: number; what: string; children: ReactNode }) {
  return (
    <details id={id} className="group rounded-3xl bg-card shadow-card ring-1 ring-black/[0.04] dark:ring-white/10" open={count > 0 && count <= 15}>
      <summary className="flex cursor-pointer list-none items-center gap-3 p-4">
        <span aria-hidden className={`flex size-10 shrink-0 items-center justify-center rounded-xl ${count ? "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300" : "bg-primary/10 text-primary"}`}>
          {count ? <Icon className="size-[18px]" /> : <CheckCircle2 className="size-[18px]" />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-semibold">{title}</span>
          <span className="block text-xs text-muted-foreground">{what}</span>
        </span>
        <span className={`rounded-full px-2.5 text-sm leading-7 font-semibold tabular-nums ${count ? "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200" : "bg-muted text-muted-foreground"}`}>{count}</span>
      </summary>
      {count > 0 && <div className="border-t px-4 py-3 text-sm">{children}</div>}
    </details>
  );
}

function Rows({ rows, note }: { rows: QuoRow[]; note?: (r: QuoRow) => ReactNode }) {
  return (
    <>
      <ul className="divide-y">
        {rows.slice(0, SHOW).map((c) => (
          <li key={c.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 py-1.5">
            <span className="font-medium">{c.name || c.company || "(no name)"}</span>
            {c.name && c.company && <span className="text-xs text-muted-foreground">{c.company}</span>}
            <span className="text-xs text-muted-foreground tabular-nums">{phones(c.phones)}</span>
            {c.emails.length > 0 && <span className="text-xs text-muted-foreground">{c.emails.join(", ")}</span>}
            {note && <span className="ml-auto text-xs">{note(c)}</span>}
          </li>
        ))}
      </ul>
      {rows.length > SHOW && <p className="pt-2 text-xs text-muted-foreground">Showing the first {SHOW} of {rows.length}. The spreadsheet has them all.</p>}
    </>
  );
}

function Groups({ groups }: { groups: { label: string; contacts: QuoRow[] }[] }) {
  return (
    <>
      <ul className="space-y-3">
        {groups.slice(0, SHOW).map((g) => (
          <li key={g.label} className="rounded-2xl bg-muted/40 px-3 py-2">
            <div className="text-xs font-semibold text-muted-foreground">{g.label} · {g.contacts.length} contacts</div>
            <Rows rows={g.contacts} />
          </li>
        ))}
      </ul>
      {groups.length > SHOW && <p className="pt-2 text-xs text-muted-foreground">Showing the first {SHOW} of {groups.length} sets. The spreadsheet has them all.</p>}
    </>
  );
}

async function Report() {
  const user = await requireOwner();
  const quo = quoFromEnv();
  if (!quo) return <EmptyState>Quo isn&apos;t connected on this site (no API key), so its contacts can&apos;t be read.</EmptyState>;
  let listed: Awaited<ReturnType<typeof quo.listContacts>>;
  try {
    listed = await quo.listContacts();
  } catch (e) {
    const why = e instanceof QuoApiError ? (e.status === 401 || e.status === 403 ? "Quo refused the API key (it may not have permission to read contacts)." : `Quo answered with an error (${e.status}).`) : "Quo didn't answer in time.";
    return <EmptyState>{why} Nothing was changed. Try again in a minute.</EmptyState>;
  }
  const crm = await user.db((tx) => tx.select({ id: s.contacts.id, firstName: s.contacts.firstName, lastName: s.contacts.lastName, phones: s.contacts.phones, emails: s.contacts.emails }).from(s.contacts).where(isNull(s.contacts.archivedAt)));
  const r = checkContacts(listed.contacts, crm);
  const dupContacts = new Set([...r.samePhone, ...r.sameEmail, ...r.sameName].flatMap((g) => g.contacts.map((c) => c.id))).size;

  if (r.total === 0)
    return (
      <EmptyState>
        Quo returned no contacts. Quo&apos;s documentation doesn&apos;t say whether contacts added inside the Quo app are included, so this may mean the API can&apos;t see them rather than that there are none.
      </EmptyState>
    );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-3xl bg-[#0c1f14] p-5 text-white shadow-raised">
        <div>
          <div className="text-3xl font-semibold tabular-nums">{r.total.toLocaleString("en-US")}</div>
          <div className="text-sm text-white/70">contacts read from Quo just now · {crm.length.toLocaleString("en-US")} people in the CRM</div>
        </div>
        <DownloadCsv csv={reportCsv(r)} filename={`quo-contacts-check-${nyDate(new Date())}.csv`} />
      </div>
      {listed.truncated && (
        <p className="flex items-center gap-2 rounded-2xl bg-amber-50 px-4 py-2 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
          <AlertTriangle className="size-4 shrink-0" /> Quo has more contacts than this page reads in one go, so the list below is incomplete.
        </p>
      )}
      <p className="px-1 text-xs text-muted-foreground">
        This page only reads. It doesn&apos;t change anything in Quo or the CRM, and it doesn&apos;t keep a copy. Quo doesn&apos;t say whether contacts added inside its app are included, so if the total looks low, that is why.
      </p>

      <Section id="same-phone" icon={Copy} title="Same phone number on more than one contact" count={r.samePhone.length} what={`Likely duplicates: ${dupContacts} contacts across all three duplicate lists.`}>
        <Groups groups={r.samePhone.map((g) => ({ label: formatPhone(g.phone), contacts: g.contacts }))} />
      </Section>
      <Section id="same-email" icon={Copy} title="Same email on more than one contact" count={r.sameEmail.length} what="Not already listed above.">
        <Groups groups={r.sameEmail.map((g) => ({ label: g.email, contacts: g.contacts }))} />
      </Section>
      <Section id="same-name" icon={Users} title="Same name more than once" count={r.sameName.length} what="Same name and company with different numbers. May be one person with two numbers.">
        <Groups groups={r.sameName.map((g) => ({ label: g.name, contacts: g.contacts }))} />
      </Section>
      <Section id="no-name" icon={UserRoundX} title="No name" count={r.noName.length} what="A number saved with no name or company.">
        <Rows rows={r.noName} />
      </Section>
      <Section id="no-phone" icon={PhoneOff} title="No phone number" count={r.noPhone.length} what="A contact in a phone system with no number.">
        <Rows rows={r.noPhone} />
      </Section>
      <Section id="bad-phone" icon={PhoneOff} title="Incomplete phone number" count={r.badPhone.length} what="Not a full number, so calls and texts can't match it.">
        <Rows rows={r.badPhone.map((b) => b.contact)} />
      </Section>
      <Section id="name-differs" icon={AlertTriangle} title="Name differs from the CRM" count={r.nameDiffers.length} what="Same phone number, but Quo and the CRM call them something different.">
        <ul className="divide-y">
          {r.nameDiffers.slice(0, SHOW).map((n) => (
            <li key={n.contact.id} className="flex flex-wrap items-baseline gap-x-3 py-1.5">
              <span className="text-xs text-muted-foreground tabular-nums">{formatPhone(n.phone)}</span>
              <span>Quo: <span className="font-medium">{n.contact.name}</span></span>
              <span>CRM: <Link href={`/contacts/${n.crmId}`} className="font-medium text-primary hover:underline">{n.crmName}</Link></span>
            </li>
          ))}
        </ul>
      </Section>
      <Section id="not-in-crm" icon={UserRoundPlus} title="In Quo, not in the CRM" count={r.notInCrm.length} what="Nobody in the CRM has this contact's number.">
        <Rows rows={r.notInCrm} />
      </Section>
      <Section id="not-in-quo" icon={UserRoundPlus} title="In the CRM, not in Quo" count={r.crmNotInQuo.length} what="People in the CRM whose number has no Quo contact, so calls from them show as a bare number.">
        <ul className="divide-y">
          {r.crmNotInQuo.slice(0, SHOW).map((p) => (
            <li key={p.id} className="flex flex-wrap items-baseline gap-x-3 py-1.5">
              <Link href={`/contacts/${p.id}`} className="font-medium text-primary hover:underline">{p.name}</Link>
              <span className="text-xs text-muted-foreground tabular-nums">{phones(p.phones)}</span>
            </li>
          ))}
        </ul>
        {r.crmNotInQuo.length > SHOW && <p className="pt-2 text-xs text-muted-foreground">Showing the first {SHOW} of {r.crmNotInQuo.length}. The spreadsheet has them all.</p>}
      </Section>
    </div>
  );
}

export default async function QuoContactsPage() {
  await requireOwner();
  return (
    <>
      <PageHeader title="Quo contacts check" description="Reads your contact list from Quo and points out duplicates, missing details, and where it disagrees with the CRM." />
      <Suspense fallback={<EmptyState>Reading your contacts from Quo… this can take up to a minute for a long list.</EmptyState>}>
        <Report />
      </Suspense>
    </>
  );
}
