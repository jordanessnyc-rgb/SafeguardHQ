"use client";

import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Saves the report (already on the page) as a CSV file. Nothing is requested from the server. */
export function DownloadCsv({ csv, filename }: { csv: string; filename: string }) {
  return (
    <Button
      className="rounded-full bg-white px-4 text-[#0c1f14] hover:bg-white/90"
      onClick={() => {
        // The BOM makes Excel read accented names correctly.
        const url = URL.createObjectURL(new Blob(["\ufeff", csv], { type: "text/csv;charset=utf-8" }));
        const a = Object.assign(document.createElement("a"), { href: url, download: filename });
        a.click();
        URL.revokeObjectURL(url);
      }}
    >
      <Download /> Download as a spreadsheet
    </Button>
  );
}
