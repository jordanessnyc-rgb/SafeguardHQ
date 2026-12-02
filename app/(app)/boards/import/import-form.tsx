"use client";

import Link from "next/link";
import { useActionState } from "react";
import { CheckCircle2, FileUp, MinusCircle } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { importBoardsAction, type BoardImportState } from "./actions";

export function BoardImportForm() {
  const [state, action, pending] = useActionState<BoardImportState, FormData>(importBoardsAction, {});
  const done = state.results?.filter((r) => r.status === "imported") ?? [];
  return (
    <div className="space-y-4">
      <div className="panel space-y-3 p-5">
        <ol className="list-decimal space-y-1 pl-5 text-sm">
          <li>
            Use the <b>.json</b> file Claude made from your Monday account, or in Monday open a board → <b>⋯</b> → <b>Export board to Excel</b> (.xlsx).
          </li>
          <li>Upload it below and click Import. A board whose name is already on your Boards list is skipped, so nothing is added twice.</li>
        </ol>
        <form action={action} className="flex flex-wrap items-center gap-2">
          <input type="file" name="file" accept=".json,.xlsx,application/json" required aria-label="Board file" className="max-w-full text-sm file:mr-3 file:rounded-md file:border-0 file:bg-muted file:px-3 file:py-1.5 file:text-sm file:font-medium" />
          <Button type="submit" disabled={pending}>
            <FileUp /> {pending ? "Importing…" : "Import"}
          </Button>
        </form>
        {state.error && <p className="text-sm text-destructive">{state.error}</p>}
      </div>

      {state.results && (
        <div className="panel space-y-3 p-5">
          <p className="flex items-center gap-2 font-semibold">
            <CheckCircle2 className="size-5 text-primary" /> Imported {done.length} {done.length === 1 ? "board" : "boards"}
          </p>
          <ul className="divide-y text-sm">
            {state.results.map((r) => (
              <li key={r.name} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 py-2">
                {r.status === "imported" ? <CheckCircle2 className="size-4 shrink-0 self-center text-primary" /> : <MinusCircle className="size-4 shrink-0 self-center text-muted-foreground" />}
                {r.boardId ? (
                  <Link href={`/boards/${r.boardId}`} className="font-medium text-primary hover:underline">{r.name}</Link>
                ) : (
                  <span className="font-medium">{r.name}</span>
                )}
                <span className="text-muted-foreground">
                  {r.status === "imported" ? `${r.items} items${r.subitems ? `, ${r.subitems} subitems` : ""}` : r.reason}
                </span>
                {r.textColumns.length > 0 && <span className="w-full pl-7 text-xs text-muted-foreground">Kept as text (names or values didn&apos;t match): {r.textColumns.join(", ")}</span>}
              </li>
            ))}
          </ul>
          <Link href="/boards" className={buttonVariants({ variant: "outline" })}>Go to Boards</Link>
        </div>
      )}
    </div>
  );
}
