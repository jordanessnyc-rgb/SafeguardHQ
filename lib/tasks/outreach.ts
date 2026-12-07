/**
 * The nightly "New violations at … — draft outreach" to-dos (lib/properties/enrich.ts) live in their own
 * workspace (Workspaces → Violation outreach) and carry this label. No imports, so the client board can use it.
 */
export const OUTREACH_LABEL = "Violation outreach";
export const OUTREACH_TITLE_SUFFIX = "— draft outreach";
export const isViolationOutreach = (i: { source: string; title: string }) => i.source === "SYSTEM_RULE" && i.title.endsWith(OUTREACH_TITLE_SUFFIX);
