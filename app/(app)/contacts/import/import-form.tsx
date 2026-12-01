"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { CheckCircle2, Download, FileUp } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { formatPhone } from "@/lib/phone";
import { cn } from "@/lib/utils";
import { previewImportAction, runImportAction, type ImportState } from "./actions";

const STATUS = {
  new: { label: "New", cls: "bg-primary/10 text-primary" },
  duplicate: { label: "Already in CRM", cls: "bg-muted text-muted-foreground" },
  error: { label: "Problem", cls: "bg-destructive/10 text-destructive" },
} as const;

export function ImportForm() {
  const [preview, previewAction, previewing] = useActionState<ImportState, FormData>(previewImportAction, {});
  const [result, importAction, importing] = useActionState<ImportState, FormData>(runImportAction, {});
  const [show, setShow] = useState<"all" | "new" | "duplicate" | "error">("all");

  if (result.done)
    return (
      <div className="panel space-y-3 p-6">
        <p className="flex items-center gap-2 text-lg font-semibold">
          <CheckCircle2 className="size-5 text-primary" /> Imported {result.done.created} {result.done.created === 1 ? "contact" : "contacts"}
        </p>
        <ul className="list-disc space-y-0.5 pl-5 text-sm text-muted-foreground">
          {result.done.orgsCreated > 0 && <li>{result.done.orgsCreated} new {result.done.orgsCreated === 1 ? "company" : "companies"} added.</li>}
          {result.done.duplicates > 0 && <li>{result.done.duplicates} skipped: already in the CRM.</li>}
          {result.done.errors > 0 && <li>{result.done.errors} skipped: problems in the row (fix them in the file and import it again; nothing is added twice).</li>}
        </ul>
        <div className="flex gap-2">
          <Link href="/contacts" className={buttonVariants()}>See contacts</Link>
          <Link href="/contacts/import" className={buttonVariants({ variant: "outline" })}>Import another file</Link>
        </div>
      </div>
    );

  const rows = preview.rows ?? [];
  const n = { new: rows.filter((r) => r.status === "new").length, duplicate: rows.filter((r) => r.status === "duplicate").length, error: rows.filter((r) => r.status === "error").length };
  const shown = rows.filter((r) => show === "all" || r.status === show).slice(0, 300);

  return (
    <div className="space-y-4">
      <div className="panel space-y-3 p-5">
        <ol className="list-decimal space-y-1 pl-5 text-sm">
          <li>
            Get the file ready: use our{" "}
            <a href="/api/contacts/export?template=1" className="font-medium text-primary underline">template</a>, or an export from Google Contacts, Outlook, GoHighLevel or Excel. Columns are matched by name (First Name, Last Name, Company, Title, Email, Phone, Notes…).
          </li>
          <li>Save it as <b>CSV</b> (Excel / Google Sheets: File → Save as / Download → CSV).</li>
          <li>Upload it: you&apos;ll see a preview first. Nothing is saved until you click Import.</li>
        </ol>
        <form action={previewAction} className="flex flex-wrap items-center gap-2">
          <input type="file" name="file" accept=".csv,text/csv,text/plain" required aria-label="CSV file" className="max-w-full text-sm file:mr-3 file:rounded-md file:border-0 file:bg-muted file:px-3 file:py-1.5 file:text-sm file:font-medium" />
          <Button type="submit" disabled={previewing}>
            <FileUp /> {previewing ? "Reading…" : "Preview"}
          </Button>
          <a href="/api/contacts/export?template=1" className={cn(buttonVariants({ variant: "ghost" }), "ml-auto")}>
            <Download /> Download template
          </a>
        </form>
        {preview.error && <p role="alert" className="text-sm text-destructive">{preview.error}</p>}
      </div>

      {rows.length > 0 && (
        <div className="panel overflow-hidden">
          <div className="flex flex-wrap items-center gap-2 border-b p-3">
            <span className="text-sm font-medium">{preview.fileName}</span>
            <span className="text-sm text-muted-foreground">· {rows.length} rows</span>
            <nav aria-label="Show" className="flex flex-wrap gap-1">
              {(["all", "new", "duplicate", "error"] as const).map((k) => (
                <button key={k} type="button" onClick={() => setShow(k)} className={cn("chip h-7 text-xs whitespace-nowrap", show === k && "chip-on")}>
                  {k === "all" ? "All" : STATUS[k].label} {k === "all" ? rows.length : n[k]}
                </button>
              ))}
            </nav>
            <form action={importAction} className="ml-auto">
              <input type="hidden" name="csv" value={preview.csv ?? ""} />
              <Button type="submit" disabled={importing || n.new === 0}>
                {importing ? "Importing…" : n.new ? `Import ${n.new} new ${n.new === 1 ? "contact" : "contacts"}` : "Nothing new to import"}
              </Button>
            </form>
          </div>
          {result.error && <p role="alert" className="border-b p-3 text-sm text-destructive">{result.error}</p>}
          {preview.ignoredColumns && preview.ignoredColumns.length > 0 && (
            <p className="border-b px-3 py-2 text-xs text-muted-foreground">Not imported (no matching field): {preview.ignoredColumns.join(", ")}</p>
          )}
          <div className="max-h-[60vh] overflow-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead className="sticky top-0 bg-card text-left text-xs text-muted-foreground">
                <tr className="border-b">
                  <th className="px-3 py-2 font-medium">Line</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                  <th className="px-3 py-2 font-medium">Name</th>
                  <th className="px-3 py-2 font-medium">Company</th>
                  <th className="px-3 py-2 font-medium">Email</th>
                  <th className="px-3 py-2 font-medium">Phone</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {shown.map((r) => (
                  <tr key={r.line} className="align-top">
                    <td className="px-3 py-1.5 text-muted-foreground tabular-nums">{r.line}</td>
                    <td className="px-3 py-1.5">
                      <span className={cn("rounded px-1.5 py-0.5 text-xs font-medium whitespace-nowrap", STATUS[r.status].cls)}>{STATUS[r.status].label}</span>
                      {r.reason && <div className="mt-0.5 max-w-56 text-xs text-muted-foreground">{r.reason}</div>}
                    </td>
                    <td className="px-3 py-1.5">{[r.firstName, r.lastName].filter(Boolean).join(" ") || "—"}{r.title && <div className="text-xs text-muted-foreground">{r.title}</div>}</td>
                    <td className="px-3 py-1.5">{r.company ?? "—"}</td>
                    <td className="px-3 py-1.5 break-all">{r.emails.join(", ") || "—"}</td>
                    <td className="px-3 py-1.5 whitespace-nowrap">{r.phones.map(formatPhone).join(", ") || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {rows.filter((r) => show === "all" || r.status === show).length > shown.length && <p className="p-3 text-xs text-muted-foreground">Showing the first 300.</p>}
          </div>
        </div>
      )}
    </div>
  );
}
