"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireStaff } from "@/lib/auth/session";
import { bundleFromMondayRows, bundleSchema, importBundle, readXlsxRows, type ImportResult } from "@/lib/boards/import";
import { teamMembers } from "@/lib/team/inbox";

export type BoardImportState = { error?: string; results?: ImportResult };

const MAX_BYTES = 4 * 1024 * 1024;

/** Upload → boards. A .json bundle (from Monday's API) or a Monday Excel export (.xlsx). */
export async function importBoardsAction(_prev: BoardImportState, form: FormData): Promise<BoardImportState> {
  const user = await requireStaff();
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: "Choose a file first." };
  if (file.size > MAX_BYTES) return { error: "That file is over 4 MB. Export one board at a time." };
  try {
    const lower = file.name.toLowerCase();
    const bundle = lower.endsWith(".json")
      ? bundleSchema.parse(JSON.parse(await file.text()))
      : lower.endsWith(".xlsx")
        ? bundleFromMondayRows(await readXlsxRows(await file.arrayBuffer()), file.name.replace(/\.xlsx$/i, "").replace(/_\d+$/, ""))
        : null;
    if (!bundle) return { error: "Use a Monday Excel export (.xlsx) or the .json file we sent you." };
    const results = await user.db(async (tx) => importBundle(tx, bundle, { id: user.id, role: user.role }, (await teamMembers(tx)).map((m) => ({ id: m.id, name: m.name }))));
    revalidatePath("/boards", "layout");
    return { results };
  } catch (e) {
    if (e instanceof z.ZodError) return { error: "That file isn't a board export we can read." };
    if (e instanceof SyntaxError) return { error: "That .json file is damaged." };
    return { error: e instanceof Error ? e.message : "Something went wrong." };
  }
}
