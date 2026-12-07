"use client";

import { useTransition } from "react";
import { CONTACT_KINDS, KIND_LABEL, type ContactKind } from "@/lib/contacts/kind-labels";
import { setContactType } from "../actions";

/** Contact type: "Automatic" follows their jobs and company; picking one fixes it. */
export function ContactTypeSelect({ id, value, auto }: { id: string; value: ContactKind | null; auto: ContactKind }) {
  const [pending, start] = useTransition();
  return (
    <label className="flex items-center gap-2 text-xs text-muted-foreground">
      Type
      <select
        defaultValue={value ?? ""}
        disabled={pending}
        onChange={(e) => start(() => setContactType(id, e.target.value))}
        aria-label="Contact type"
        className="h-7 rounded-md border bg-card px-1.5 text-xs text-foreground"
      >
        <option value="">Automatic ({KIND_LABEL[auto]})</option>
        {CONTACT_KINDS.map((k) => (
          <option key={k} value={k}>{KIND_LABEL[k]}</option>
        ))}
      </select>
    </label>
  );
}
