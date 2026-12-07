/**
 * The nightly "New violations at … — draft outreach" to-dos (lib/properties/enrich.ts) get their own
 * folder on Team to-dos and this label. No imports, so the client board can use it.
 */
export const OUTREACH_LABEL = "Violation outreach";
export const isViolationOutreach = (i: { source: string; title: string }) => i.source === "SYSTEM_RULE" && i.title.endsWith("— draft outreach");
