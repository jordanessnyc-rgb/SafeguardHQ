"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireStaff } from "@/lib/auth/session";
import { planImport, runImport, type ImportRow } from "@/lib/contacts/import";

export type ImportState = {
  error?: string;
  csv?: string;
  fileName?: string;
  rows?: ImportRow[];
  ignoredColumns?: string[];
  done?: { created: number; orgsCreated: number; duplicates: number; errors: number };
};

const MAX_BYTES = 2_000_000;

/** Step 1: read the file and show what would happen. Nothing is saved. */
export async function previewImportAction(_prev: ImportState, form: FormData): Promise<ImportState> {
  const user = await requireStaff();
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: "Choose a CSV file first." };
  if (file.size > MAX_BYTES) return { error: "That file is over 2 MB. Split it into smaller files." };
  if (!/\.(csv|txt)$/i.test(file.name) && !/csv|text\/plain/.test(file.type)) return { error: "Save the sheet as CSV first (Excel or Google Sheets: File → Save as / Download → CSV)." };
  const csv = await file.text();
  const plan = await user.db((tx) => planImport(tx, csv));
  if (plan.error) return { error: plan.error };
  return { csv, fileName: file.name, rows: plan.rows, ignoredColumns: plan.ignoredColumns };
}

/** Step 2: check the same file again (someone may have added contacts meanwhile) and save the new rows. */
export async function runImportAction(_prev: ImportState, form: FormData): Promise<ImportState> {
  const user = await requireStaff();
  const csv = z.string().max(MAX_BYTES).parse(String(form.get("csv") ?? ""));
  const result = await user.db(async (tx) => {
    const plan = await planImport(tx, csv);
    if (plan.error) return { error: plan.error };
    const r = await runImport(tx, plan.rows);
    return {
      done: { ...r, duplicates: plan.rows.filter((x) => x.status === "duplicate").length, errors: plan.rows.filter((x) => x.status === "error").length },
    };
  });
  revalidatePath("/contacts");
  return result;
}
