"use client";

/** "@Name" buttons under the note box: insert a tag at the cursor in the textarea with this id. */
export function TagButtons({ target, people }: { target: string; people: { id: string; tag: string }[] }) {
  if (!people.length) return null;
  return (
    <span className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
      Tag:
      {people.map((p) => (
        <button
          key={p.id}
          type="button"
          onClick={() => {
            const box = document.getElementById(target) as HTMLTextAreaElement | null;
            if (!box) return;
            const at = box.selectionStart ?? box.value.length;
            const before = box.value.slice(0, at);
            box.setRangeText(`${before && !/\s$/.test(before) ? " " : ""}@${p.tag} `, at, box.selectionEnd ?? at, "end");
            box.focus();
          }}
          className="rounded-full bg-card px-2 py-0.5 ring-1 ring-black/[0.08] hover:text-primary dark:ring-white/10"
        >
          @{p.tag}
        </button>
      ))}
    </span>
  );
}
