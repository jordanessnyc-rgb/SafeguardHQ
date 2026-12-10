/**
 * Features switched off because the team wasn't using them (Jordan, 2026-12-03). "Off" means hidden,
 * not deleted: the page leaves the menu, search and Today, and its background jobs stop, but its code,
 * data and address stay, so setting a flag back to true brings it back exactly as it was.
 */
export const FEATURES = {
  /** Daily route planner (/route). */
  route: false,
  /** Mailer campaigns (/campaigns). */
  campaigns: false,
  /** Government bids (/bids), its City Record / alert-email ingest, and its lines on Today and in the digest. */
  bids: false,
  /** "All tasks" list (/tasks). Tasks themselves stay: Team to-dos, Today, jobs and Messages use them. */
  allTasksPage: false,
  /** Compliance in the menu (/compliance). */
  complianceMenu: false,
  /**
   * Compliance reminders (Jordan, 2026-12-04): the "cycle due again" and "licence / insurance expiring"
   * rows on Today, their sections in the daily digest, and the worker job that creates their tasks.
   * The dates themselves stay on the jobs, credentials and subs, and on the Compliance page.
   */
  complianceReminders: false,
  /** Team chat in the menu (/team-chat), switched off 2026-12-10 at the team's request. Messages stay. */
  teamChat: false,
} as const;

/** Worker tasks that no longer run. System health skips them instead of warning that they've stalled. */
export const STOPPED_TASKS: string[] = [...(FEATURES.bids ? [] : ["bids-city-record", "bids-email"]), ...(FEATURES.complianceReminders ? [] : ["compliance"])];

/** Menu and search entries that are hidden while their feature is off. */
export const HIDDEN_PATHS: string[] = [
  ...(FEATURES.route ? [] : ["/route"]),
  ...(FEATURES.campaigns ? [] : ["/campaigns"]),
  ...(FEATURES.bids ? [] : ["/bids", "/bids/new"]),
  ...(FEATURES.allTasksPage ? [] : ["/tasks"]),
  ...(FEATURES.complianceMenu ? [] : ["/compliance"]),
  ...(FEATURES.teamChat ? [] : ["/team-chat"]),
];
