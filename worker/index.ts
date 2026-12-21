/**
 * Long-running worker (Railway / Fly.io):
 *  - nightly NYC Open Data refresh for active properties (SPEC §6.5, pg-boss schedule)
 *  - Titan IMAP listener → email ingest, EMSL parser (SPEC §6.3)
 *  - AI triage of inbound email/SMS (SPEC §9.1), every 30s; AI call extraction (SPEC §9.3), every minute
 *  - mail health check → SMS alert to Jordan (every 5 min)
 *  - FreshBooks draft invoices for Delivered jobs (every minute, SPEC §6.2); invoice history import on request
 *  - weekday daily digest (checked every 5 min, sent once per day, SPEC §9.7)
 *  - proposal follow-up drafts + tasks (every 30 min, business hours; never sent without approval)
 *  - compliance cycles for Closed jobs + license/COI expiry alerts (SPEC §6.6, §10), every 15 min
 *  - scheduled inspections → Titan calendar over CalDAV (SPEC §6.3), every 5 min
 *  - DocuSign webhook deliveries left unprocessed are retried (SPEC §6.7), every 20 min
 *  - weekly CSV export → Google Drive or the private Supabase Storage "backups" bucket (SPEC §13)
 *  - bid listings: NYC City Record open data every 6 h; bid alert emails → bids every 2 min (SPEC §8)
 *  - workflows (Automations page): new events → runs, due runs advanced, every minute
 *
 * Uses the privileged DATABASE_URL connection (no user session): writes bypass RLS by design.
 */
import "dotenv/config";
import { and, isNull, or, sql } from "drizzle-orm";
import { PgBoss } from "pg-boss";
import { adminDb, adminPool, schema as s } from "@/lib/db";
import { col } from "@/lib/db/sql";
import { enrichProperty } from "@/lib/properties/enrich";
import { triagePending } from "@/lib/ai/classify";
import { extractPendingCalls } from "@/lib/ai/call-extract";
import { driveFromEnv } from "@/lib/integrations/google-drive";
import { quoFromEnv } from "@/lib/integrations/quo";
import { mailSenderFromEnv, titanConfigsFromEnv } from "@/lib/integrations/titan-mail";
import { freshbooksFromEnv } from "@/lib/integrations/freshbooks";
import { invoiceDeliveredJobs } from "@/lib/money/invoicing";
import { runRequestedHistoryImport } from "@/lib/money/history";
import { sendDigestIfDue } from "@/lib/money/digest";
import { scheduleNextCycles } from "@/lib/compliance/cycles";
import { draftProposalFollowUps } from "@/lib/pipeline/followups";
import { raiseExpiryAlerts } from "@/lib/compliance/expiry";
import { syncCalendar } from "@/lib/calendar/sync";
import { titanCalendarFromEnv } from "@/lib/integrations/titan-calendar";
import { docusignFromEnv } from "@/lib/integrations/docusign";
import { retryDocuSignDeliveries } from "@/lib/docs/esign";
import { bidsFromPendingEmails, ingestCityRecord } from "@/lib/bids/ingest";
import { FEATURES } from "@/lib/features";
import { storageDownloader } from "@/lib/supabase/service";
import { storageUploader, supabaseService } from "@/lib/supabase/service";
import { recordRun } from "@/lib/admin/health";
import { driveTarget, runWeeklyExport, storageTarget } from "@/lib/backup/export";
import { captureError } from "@/lib/observability";
import { initWorkerSentry } from "./sentry";
import { mailHealthCheck } from "./health";
import { runMailListener } from "./mail";
import { graphFromEnv } from "@/lib/integrations/microsoft-graph";
import { recordSync, syncTracker } from "@/lib/airnyc/graph-sync";
import { runAutomations } from "@/lib/automation/engine";
import { syncTypeTags } from "@/lib/contacts/type-tags";

/** Runs fn every `ms`, never overlapping itself. */
function every(ms: number, name: string, fn: () => Promise<unknown>) {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    let error: unknown = null;
    try {
      await fn();
    } catch (e) {
      error = e;
      console.error(`[${name}]`, (e as Error).message);
      captureError(e, { task: name });
    } finally {
      running = false;
    }
    // Shown on the owner's admin health page; never let bookkeeping break the task loop.
    await recordRun(adminDb(), name, ms / 1000, error).catch((e) => console.error("[worker-status]", (e as Error).message));
  };
  void tick();
  return setInterval(tick, ms);
}

const Q = {
  nightly: "enrich-active-properties",
  one: "enrich-property",
  dead: "dead-letter",
  export: "weekly-export",
} as const;

/**
 * Same "active relationship" as lib/properties/enrich.ts: any job that wasn't Lost, an active
 * OWNER/MANAGER contact, or an open AIRnyc case.
 */
export async function activePropertyIds(): Promise<string[]> {
  const db = adminDb();
  const rows = await db
    .selectDistinct({ id: s.properties.id })
    .from(s.properties)
    .where(
      and(
        isNull(s.properties.archivedAt),
        or(
          sql`exists (select 1 from ${s.jobs} j where j.property_id = ${col(s.properties.id)} and j.archived_at is null and j.stage <> 'LOST')`,
          sql`exists (select 1 from ${s.propertyRoles} r where r.property_id = ${col(s.properties.id)} and r.active and r.role in ('OWNER','MANAGER'))`,
          sql`exists (select 1 from ${s.airnycCases} c where c.property_id = ${col(s.properties.id)} and c.archived_at is null and c.stage not in ('PAID','LOST'))`,
        ),
      ),
    );
  return rows.map((r) => r.id);
}

async function main() {
  initWorkerSentry();
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  const boss = new PgBoss(url);
  boss.on("error", (e) => console.error("[pg-boss]", e));
  await boss.start();

  await boss.createQueue(Q.dead);
  await boss.createQueue(Q.nightly, { retryLimit: 2, retryBackoff: true, deadLetter: Q.dead });
  await boss.createQueue(Q.one, { retryLimit: 3, retryDelay: 60, retryBackoff: true, deadLetter: Q.dead });

  // 3:00 AM New York, after the city's overnight dataset refreshes.
  await boss.schedule(Q.nightly, "0 3 * * *", null, { tz: "America/New_York" });

  // Weekly export (SPEC §13): Sundays 2:00 AM New York. Failures retry, then show on /admin.
  // Google Drive when configured, else the private Supabase Storage bucket.
  const drive = driveFromEnv();
  const exportFolder = process.env.GOOGLE_DRIVE_EXPORT_FOLDER_ID;
  const backupTarget = drive && exportFolder ? driveTarget(drive, exportFolder) : storageTarget(supabaseService());
  await boss.createQueue(Q.export, { retryLimit: 3, retryDelay: 600, retryBackoff: true, deadLetter: Q.dead });
  await boss.schedule(Q.export, "0 2 * * 0", null, { tz: "America/New_York" });
  await boss.work(Q.export, async () => {
    try {
      const r = await runWeeklyExport(adminPool(), backupTarget);
      console.log(`[export] ${backupTarget.kind} ${r.name}: ${r.uploaded ? `uploaded (${Object.keys(r.tables).length} tables)` : "already there"}, ${r.trashed} old export(s) removed`);
      await recordRun(adminDb(), "weekly-export", 7 * 86_400, null);
    } catch (e) {
      await recordRun(adminDb(), "weekly-export", 7 * 86_400, e).catch(() => {});
      throw e; // pg-boss retries, then dead-letters it
    }
  });
  // No export yet (new install, or the destination changed) → make the first one now, not next Sunday.
  if (!(await backupTarget.list().catch(() => [{ id: "?", name: "?" }])).length) await boss.send(Q.export, null, { singletonKey: "first-export" });

  await boss.work(Q.nightly, async () => {
    const ids = await activePropertyIds();
    for (const propertyId of ids) {
      await boss.send(Q.one, { propertyId }, { singletonKey: propertyId });
    }
    console.log(`[nightly] queued ${ids.length} properties for enrichment`);
  });

  await boss.work<{ propertyId: string }>(Q.one, async ([job]) => {
    const out = await enrichProperty(adminDb(), job.data.propertyId);
    if (out.status === "FAILED") throw new Error(out.errors.join("; ")); // retried with backoff
    console.log(`[enrich] ${job.data.propertyId}: ${out.status}, ${out.openCount} open, ${out.newOpenViolations} new`);
  });

  const timers: NodeJS.Timeout[] = [];
  timers.push(every(60_000, "heartbeat", async () => {}));
  // People's type tags (Client, Lead, Past client, …) follow their type on the People page.
  timers.push(every(60 * 60_000, "type-tags", async () => {
    const r = await syncTypeTags(adminDb());
    if (r.added || r.removed) console.log(`[type-tags] +${r.added} −${r.removed}`);
  }));
  const abort = new AbortController();

  // TITAN_USER first (it also sends), then each team member's own mailbox (TITAN_USER_2, _3, …).
  const mailboxes = titanConfigsFromEnv();
  if (mailboxes.length) {
    const quo = quoFromEnv();
    const startedAt = new Date();
    const others = mailboxes.slice(1).map((c) => c.user);
    mailboxes.forEach((cfg, i) => {
      void runMailListener(
        { db: adminDb(), cfg, storage: storageUploader(), drive: driveFromEnv(), primary: i === 0, otherMailboxes: i === 0 ? others : [] },
        abort.signal,
      );
      timers.push(every(5 * 60_000, i === 0 ? "mail-health" : `mail-health ${cfg.user}`, () => mailHealthCheck(adminDb(), cfg.user, quo, new Date(), startedAt)));
    });
    console.log(`[mail] reading ${mailboxes.length} mailbox(es): ${mailboxes.map((c) => c.user).join(", ")}`);
  } else {
    console.log("[mail] TITAN_USER/TITAN_PASSWORD not set — email listener disabled");
  }

  if (process.env.ANTHROPIC_API_KEY) {
    timers.push(every(30_000, "triage", () => triagePending(adminDb())));
    timers.push(every(60_000, "call-extract", () => extractPendingCalls(adminDb())));
  } else {
    console.log("[triage] ANTHROPIC_API_KEY not set — inbound messages stay PENDING for manual review");
  }

  const fb = freshbooksFromEnv(adminDb());
  if (fb) {
    timers.push(
      every(60_000, "invoices", async () => {
        for (const o of await invoiceDeliveredJobs(adminDb(), fb)) console.log(`[invoices] ${o.status} ${o.invoiceId ?? ""} ${o.reason ?? ""}`.trim());
      }),
    );
    timers.push(
      every(60_000, "invoice-history", async () => {
        const r = await runRequestedHistoryImport(adminDb(), fb);
        if (r) console.log(`[invoice-history] ${r.invoices} invoices, ${r.jobsCreated} past jobs created, ${r.payments} payments`);
      }),
    );
  } else {
    console.log("[invoices] FRESHBOOKS_CLIENT_ID/SECRET not set — no draft invoices");
  }

  timers.push(
    every(5 * 60_000, "digest", async () => {
      const r = await sendDigestIfDue(adminDb(), { mail: mailSenderFromEnv(), quo: quoFromEnv() });
      if (r === "sent" || r === "no-recipients") console.log(`[digest] ${r}`);
    }),
  );

  // Workflows (Automations page): start runs for new events, then carry due runs forward. Workflows never
  // send: their emails/texts are Outbox drafts a person approves.
  timers.push(
    every(60_000, "automations", async () => {
      const r = await runAutomations(adminDb());
      if (r.started || r.advanced || r.failed) console.log(`[automations] ${r.started} started, ${r.advanced} advanced, ${r.failed} failed`);
    }),
  );

  timers.push(
    every(30 * 60_000, "follow-ups", async () => {
      const drafted = await draftProposalFollowUps(adminDb());
      if (drafted.length) console.log(`[follow-ups] ${drafted.length} proposal follow-up(s) drafted`);
    }),
  );

  // Compliance reminders are switched off (lib/features.ts): no next-cycle or expiry tasks are created.
  if (FEATURES.complianceReminders) timers.push(
    every(15 * 60_000, "compliance", async () => {
      const cycles = await scheduleNextCycles(adminDb());
      const alerts = await raiseExpiryAlerts(adminDb());
      if (cycles.length || alerts.length) console.log(`[compliance] ${cycles.length} cycles scheduled, ${alerts.length} expiry alerts`);
    }),
  );

  if (titanCalendarFromEnv()) {
    timers.push(
      every(5 * 60_000, "calendar", async () => {
        // The calendar picked in Settings → Calendar (read each run, so a change applies without a restart).
        const [cfg] = await adminDb().select({ url: s.settings.calendarWriteUrl }).from(s.settings);
        const r = await syncCalendar(adminDb(), titanCalendarFromEnv(cfg?.url)!);
        if (r.written || r.removed || r.errors) console.log(`[calendar] ${r.written} written, ${r.removed} removed, ${r.errors} errors`);
      }),
    );
  } else {
    console.log("[calendar] TITAN_CALDAV_ENABLED not set — scheduled jobs aren't copied to the Titan calendar");
  }

  if (graphFromEnv()) {
    timers.push(
      every(15 * 60_000, "airnyc-graph", async () => {
        // Only while Settings → AIRnyc is on "Microsoft Graph"; the tracker/folder addresses are read each run.
        const [cfg] = await adminDb().select().from(s.settings);
        if (cfg?.airnycMode !== "GRAPH" || !cfg.airnycTrackerUrl) return;
        try {
          const r = await syncTracker(adminDb(), graphFromEnv()!, cfg);
          await recordSync(adminDb(), r);
          if (r.created || r.updated || r.warnings.length) console.log(`[airnyc-graph] ${r.rows} rows: ${r.created} new, ${r.updated} updated, ${r.foldersLinked} folders linked${r.warnings.length ? `; ${r.warnings.join(" ")}` : ""}`);
        } catch (e) {
          await recordSync(adminDb(), e as Error);
          console.log("[airnyc-graph]", (e as Error).message);
        }
      }),
    );
  }

  const ds = docusignFromEnv();
  if (ds) timers.push(every(20 * 60_000, "docusign", () => retryDocuSignDeliveries(adminDb(), ds, { ...storageUploader(), ...storageDownloader() })));

  // Government bids are switched off (lib/features.ts): no City Record pulls, no bid-email parsing.
  if (FEATURES.bids) timers.push(
    every(6 * 3600_000, "bids-city-record", async () => {
      const r = await ingestCityRecord(adminDb());
      if (r.inserted) console.log(`[bids] City Record: ${r.inserted} new of ${r.matched} matching`);
    }),
  );
  if (FEATURES.bids && process.env.ANTHROPIC_API_KEY) {
    timers.push(every(2 * 60_000, "bids-email", async () => {
      const n = await bidsFromPendingEmails(adminDb());
      if (n) console.log(`[bids] ${n} new from alert emails`);
    }));
  }

  console.log("Worker started.");
  const stop = async () => {
    abort.abort();
    timers.forEach(clearInterval);
    await boss.stop({ graceful: true });
    process.exit(0);
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
}

if (require.main === module) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}

