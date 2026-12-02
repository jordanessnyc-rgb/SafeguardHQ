"use client";

import { useState } from "react";
import { ActionForm, SubmitButton } from "@/components/forms";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { createBoardAction } from "./actions";

export function NewBoardForm({ templates, isOwner }: { templates: { key: string; name: string; description: string; columns: string[] }[]; isOwner: boolean }) {
  const [pick, setPick] = useState(templates[0]?.key ?? "blank");
  return (
    <ActionForm action={createBoardAction} className="max-w-3xl space-y-4">
      <label className="block space-y-1">
        <span className="text-sm font-medium">Board name</span>
        <Input name="name" required maxLength={200} placeholder="e.g. Lead Inspection Reports" />
      </label>
      <input type="hidden" name="template" value={pick} />
      <fieldset className="space-y-2">
        <legend className="mb-1 text-sm font-medium">Start from</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {templates.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setPick(t.key)}
              aria-pressed={pick === t.key}
              className={cn("panel space-y-1 p-3 text-left transition-colors hover:ring-primary/30", pick === t.key && "ring-2 ring-primary/50")}
            >
              <div className="font-semibold">{t.name}</div>
              <div className="text-xs text-muted-foreground">{t.description}</div>
              <div className="text-[11px] text-muted-foreground">Columns: {t.columns.join(" · ")}</div>
            </button>
          ))}
        </div>
      </fieldset>
      {isOwner && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="ownerOnly" className="size-4 accent-primary" /> Owner only (VAs won&apos;t see this board; use it for anything with prices)
        </label>
      )}
      <SubmitButton>Create board</SubmitButton>
    </ActionForm>
  );
}
