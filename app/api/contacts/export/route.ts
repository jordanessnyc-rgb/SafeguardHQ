import { NextResponse, type NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth/session";
import { toCsv } from "@/lib/backup/export";
import { EXPORT_COLUMNS, exportRows, TEMPLATE_ROWS } from "@/lib/contacts/import";

/**
 * Contacts as a CSV (opens in Excel / Google Sheets): `?template=1` gives the empty import template with
 * one example row. Office staff only; RLS applies.
 */
export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user || (user.role !== "OWNER" && user.role !== "VA")) return new NextResponse("Unauthorized", { status: 401 });
  const template = req.nextUrl.searchParams.get("template") === "1";
  const rows = template ? TEMPLATE_ROWS : await user.db((tx) => exportRows(tx));
  const date = new Date().toISOString().slice(0, 10);
  const name = template ? "ess-contacts-template.csv" : `ess-contacts-${date}.csv`;
  return new NextResponse("﻿" + toCsv([...EXPORT_COLUMNS], rows), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${name}"`,
      "cache-control": "no-store",
    },
  });
}
