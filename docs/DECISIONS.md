# Decisions log

Deviations from / clarifications of `docs/SPEC.md`, and what the official docs said when checked.

## 2026-09-24 — Phase 1

### API verification (CLAUDE.md rule 2)
| Item | Spec said | Docs / live check said | What we did |
|---|---|---|---|
| NYC GeoSearch | "GeoSearch (or Geoclient)" | `GET geosearch.planninglabs.nyc/v2/search?text=` returns GeoJSON; BBL/BIN at `properties.addendum.pad.{bbl,bin}`; coords `[lng,lat]`; no key | Used `/v2/search`. PAD placeholder "million BINs" (`x000000`) treated as no BIN. |
| Open Data dataset IDs | `wvxf-dwi5`, `tesw-yqqr`, `feu5-w2e2`, `64uk-42ks`, `3h2n-5cm9`, `6bgk-3dad` | All six confirmed live via `/api/views/{id}.json` | HPD violations by `bbl`; DOB + ECB by `bin`; HPD registrations by unpadded `boroid/block/lot`; PLUTO `bbl` is numeric (`4001750027.00000000`). |
| Socrata limits | — | Default `$limit` 1,000; token via `X-App-Token`; unthrottled with token | Page with `$limit=1000&$offset`, stable `$order …, :id`, cap 5,000 rows/dataset/property. |
| Google Drive | "clone the folder template" | Folders can't be copied; `files.copy` takes one parent; service accounts have **no storage quota** | Recursive create-folder + copy-file. Service accounts only work with a Shared Drive; OAuth refresh token supported as the alternative. |
| Supabase SSR auth | magic link | Next 16 uses `proxy.ts`; protect with `getClaims()`; SSR magic links use `/auth/confirm?token_hash=…&type=email` + `verifyOtp` | Implemented that; `/auth/confirm` also accepts a PKCE `code`. Email templates must be changed (RUNBOOK). |
| Supabase invites | — | `inviteUserByEmail` can't set `app_metadata` | Owner invite creates the user, then sets `profiles.role` directly (owner-only via RLS). |
| Supabase config | — | `[auth.email] enable_signup=false` disables email login entirely | Invite-only = global "Allow new users to sign up" OFF, email provider ON. |
| Drizzle + RLS | — | Supabase `postgres` has BYPASSRLS; set `request.jwt.claims` + `set local role authenticated` per transaction | All request-time queries go through `runAsUser()`. |

### Data model
- **Properties unique on (bbl, unit)**, not bbl alone: tenant/unit-level jobs in one building share a BBL.
- **`sub_profiles.default_rates` → `sub_costs` rows with `is_rate_card = true`.** RLS is row-level, so an owner-only column inside a VA-readable table isn't enforceable. The same logic moved campaign spend into `campaign_costs`.
- **`invoices_cache` and `sub_costs` exist now** (empty until Phase 3) so the financial-table RLS is tested from day one.
- **Stage rules live in a DB trigger** (`enforce_job_stage_rules`, SECURITY DEFINER so it sees priced docs a VA can't). `lib/pipeline/rules.ts` mirrors it for UI hints; both are tested. They also apply on INSERT, so a job can't be created straight into Delivered. A report in status SENT counts as FINAL.
- Stages are stored by key (`LAB_PENDING`, …), with a composite FK to `pipeline_stages`. Terminal stages are Closed, Next Cycle Scheduled, and Lost. Lost can't be entered from them.
- AIRNYC-service jobs use the Inspection pipeline; the case has its own AIRNYC pipeline. We added a terminal "Not Proceeding" (`LOST`) case stage, which isn't in the spec.
- `stale_after_days` defaults are guesses. Jordan can tune them in Settings.

### Security
- RLS is enabled on every public table but not FORCEd: the SECURITY DEFINER role helpers need the owner to bypass RLS, otherwise the `profiles` policy recurses.
- FIELD and SUB roles have **no policies yet**, so they have no access. Assigned-job policies come with the field view and sub portal.
- AIRnyc member fields are encrypted in the app with AES-256-GCM (`lib/crypto.ts`, `v1.` prefix so the key can be rotated), not pgcrypto. This keeps the key out of SQL and statement logs. The `case_id` stays plaintext because email parsing needs to match on it. The case→property link reveals the building but not the unit or member.
- AIRnyc reads are audited by `lib/airnyc/cases.ts` (one `audit_log` row per case per view), because Postgres has no SELECT triggers. Financial-table changes are audited by trigger.
- Priced documents go to the owner-only `job-files-pricing` bucket, so storage RLS protects the file as well as the row.

### Behaviour
- "Active relationship" for violation alerts and the nightly refresh means: any non-archived job not Lost, or an active OWNER/MANAGER property contact, or an open AIRnyc case. Past clients count.
- The first enrichment of a property never raises alerts; only violations that appear later do.
- Open Data enrichment runs inline on property create (so violations show immediately) and nightly at 3 AM ET in the worker (pg-boss).
- Drive folder creation is inline and best-effort. Jobs never fail because Drive is down, and the job page has a retry. It reuses a same-named folder instead of duplicating.
- Kanban drag-and-drop is desktop only. On phones, use the stage selector on the job page.
- Server-action uploads are capped at 4 MB (Vercel's limit is 4.5 MB). Big photo sets will upload straight from the browser in the Phase 4 field view.

### Not in Phase 1 (deliberately)
Owner 2FA (Supabase TOTP) is in §13 but not in Phase 1's list. It's planned before real client data goes in. Also deferred: FreshBooks invoice on Delivered (a trigger hook point is marked), the Quo and Titan integrations, and the compliance calendar.

## 2026-09-24 — Phase 2 (Communications)

### API verification
| Item | Spec said | Docs / live check said | What we did |
|---|---|---|---|
| Quo API versions | `Quo-Api-Version: 2026-03-30` | Two generations run side by side: **2026-03-30** (header-versioned) has webhooks, users, contacts (read-only); **v1** (path-versioned) still owns messages, calls, transcripts, summaries, and phone numbers | Webhooks are created on 2026-03-30; sending SMS uses `POST /v1/messages`; line import uses `GET /v1/phone-numbers`. Auth header is the raw key (`Authorization: <key>`, no Bearer). |
| Quo webhook signing | "verify signature; dedupe on `webhook-id`" | Standard Webhooks: `webhook-id` / `webhook-timestamp` / `webhook-signature: v1,<b64>`, HMAC-SHA256 over `id.timestamp.body`, secret `whsec_<b64>`. `webhook-id` is per delivery and stable across retries. Retries for about 27h. Ordering not guaranteed. | Implemented in `lib/integrations/quo.ts` with a 5-minute timestamp tolerance and multi-signature (key rotation) support. Dedupe ledger: `webhook_deliveries(provider, delivery_id)`, row-locked while processing. |
| Quo payloads | `data.links.quo`, `nextSteps` | Envelope `{id,type,data:{resource,context,links}}`. SMS text is `resource.text`, not `body`. The counterpart number is `context.senderIdentifier`/`recipientIdentifiers` (messages) or `context.participants.external` (calls). `summary` is a **string array**. Summary/transcript events use `resource.callId`. | Parsed accordingly. Calls upsert by call ID, so a summary that arrives before `call.completed` still lands correctly. |
| Quo events | message.received/delivered, call.* , contact.updated | All confirmed. `call.missed` and `message.failed/undelivered` also exist. | Handled: message.*, call.completed, call.missed, call.summary.completed, call.transcript.completed, contact.updated. Everything else is acknowledged and ignored. |
| Titan | IMAP 993 / SMTP 465 or 587. "Titan blocks third-party IMAP when 2FA is on." | Hosts/ports confirmed. Titan now offers **app passwords with 2FA on**. The docs conflict on whether SMTP sends are auto-filed in Sent. IDLE support isn't documented. | Use an app password on `crm@`. The Sent APPEND is behind `MAIL_APPEND_TO_SENT` (default on — turn it off if duplicates appear). If IDLE is missing, imapflow polls every 60s. |
| imapflow v2 / nodemailer v10 | — | imapflow does **not** auto-reconnect. It only auto-IDLEs when no mailbox lock is held. `uidValidity` is a bigint. nodemailer ignores `NODE_TLS_REJECT_UNAUTHORIZED`. | The worker owns the reconnect/backoff loop, holds the lock only per fetch (holding it permanently made new mail wait 20–35s; releasing it brought pickup down to about 1s), and stores UIDVALIDITY as text. |
| Anthropic | Haiku for classification | Structured outputs (`messages.parse` + `zodOutputFormat`) are supported on Haiku 4.5. | Triage uses `claude-haiku-4-5` (`AI_MODEL_CLASSIFY`), with the schema enforced by the API and validated again client-side. |

### Behaviour
- **Missed-call text-back is a draft unless `auto_send_sms` is on** (CLAUDE.md rule 6). It creates an Outbox draft plus an "Approve" task. It fires at most once per number per 24h, and never to do-not-contact contacts. When auto-send is on, the text is approved inside the webhook transaction and sent **after commit**, so a retry can't text twice.
- **Staff "Send now" counts as a human approval.** Approval runs under the user's RLS; the actual SMTP/Quo call runs *outside* any DB transaction.
- **Template placeholders:** manual compose shows unfilled fields as `[scheduled date]` and refuses to send until they're filled. Automatic messages drop empty fields.
- **Unknown numbers** create a `source=QUO` contact plus a "New inbound — qualify" task, once. Calls and texts are also filed under the contact's job when it has exactly one open job.
- **Summaries/transcripts** are ignored unless Settings → Communications → "Quo call summaries" is on (they need a Business or Scale plan). Next steps become `QUO_NEXT_STEP` tasks exactly once per call.
- **Email job matching order:** reply thread → `ESS-YYYY-####` in subject/body → a property address in the subject (only when it has exactly one open job) → AIRnyc case ID. ESS-sent copies (from our own domains) are stored as `EMAIL_OUT`.
- **EMSL parser.** Confirmed with Jordan on 2026-09-24 using a real EMSL file:
  - EMSL results emails carry **three attachments**. The one whose name ends in `002` holds the lab report and chain of custody. It's attached to the samples and filed as the job's LAB_RESULT document.
  - The other attachments include EMSL's **invoice** (ESS's lab cost). They go to the owner-only storage bucket, are marked contains-pricing, and stay out of the shared Drive folder.
  - EMSL's file names contain the 9-digit order number and the property address, e.g. `…_062654144__420_Central_Park_West_New_York_NY_10025_Apt_2E`.
  - Matching order: a pending sample's COC number, then an ESS job number, then the **property address + unit** from the email or file names. The address match is only accepted when it points to a single job.
  - A job moves from Lab Pending to Drafting when no samples are still out. Anything unmatched becomes an owner task.
- **The first IMAP connect starts from "now"** (it doesn't backfill the inbox). A UIDVALIDITY change also resets the cursor. A message that fails to import advances the cursor and opens a task, so one bad message can't stall the mailbox.
- **Health alert:** an SMS to `settings.health_alert_phone` when IMAP auth fails or there's been no successful sync for 15 minutes. It re-alerts at most hourly and allows a 15-minute grace period after the worker starts. Empty polls count as successful syncs.
- **AI triage:** confidence below `triage_confidence_threshold` (default 0.75), or category OTHER, goes to the Inbox review queue. A confident NEW_LEAD also creates a lead task. Confident EXISTING_JOB with a job-number hint files the message under that job. Call-transcript extraction (§9.3) and drafted replies (§9.2) are Phase 4.

### AIRnyc data (CLAUDE.md rule 5)
- **Sealed content:** anything AIRnyc-linked — the Quo line with key `AIRNYC`, an email with a case ID, a sender domain on the AIRnyc list, or a message about a case — stores subject/body/summary/transcript **encrypted** in `activities.sensitive_enc`. Raw payloads are dropped, and the webhook delivery log keeps IDs only (a test caught plaintext in both before this was fixed). Viewing goes through an audited "Reveal".
- **AI calls:** the wrapper blocks AIRnyc-linked calls while `airnyc_ai_allowed=false`, and logs the block to `ai_calls`. Triage doesn't even decrypt the content in that case. When AI is allowed, text is redacted before it's sent and un-redacted afterwards.
- **Outbox drafts to AIRnyc members stay unencrypted until sent** (the sealed copy is on the timeline). Jordan decided this on 2026-09-24: no HIPAA or similar rules apply to these drafts. Member fields on the case record are still encrypted.

### Deferred (not in the Phase 2 list)
- Pushing new CRM contacts to Quo (§6.1 contact sync). `contact.updated` is pulled and links `quo_contact_id`.
- The "Going cold" lead-SLA list (it lands with the Phase 3 daily digest).
- AIRnyc email mode (§7.4 mode 2) is Phase 5. Case-ID emails are already sealed and linked.

## 2026-09-24 — Phase 3 (Money)

### API verification (FreshBooks)
| Item | Spec said | Docs said | What we did |
|---|---|---|---|
| OAuth | OAuth 2 | Authorize at `auth.freshbooks.com/oauth/authorize`; token at `POST api.freshbooks.com/auth/oauth/token` (JSON body). **The redirect URI must be HTTPS**, even in development. Access tokens last 12h. **Refresh tokens are single-use**: each refresh returns a new pair, and the old refresh token stops working. | Tokens are stored encrypted (AES-256-GCM, same key as AIRnyc fields). Refresh happens 2 minutes before expiry, under a Postgres advisory lock plus `select … for update`, so the web app and worker can't both spend the same refresh token. A 401 forces one refresh, then one retry. |
| Account ID | — | `GET /auth/api/v1/users/me` → `response.business_memberships[].business.account_id`. Accounting URLs are `/accounting/account/{account_id}/…`. | Saved on the connection row. |
| Invoices | "Create DRAFT invoice" | New invoices are drafts by default. Sending is a separate `PUT` with `action_email: true` + `email_recipients`. Lines use `unit_cost: {amount, code}` + `qty`. `due_offset_days` sets the due date. | Drafts only. `action_email` is used only when Settings → "Auto-send FreshBooks invoices" is on (CLAUDE.md rule 6). |
| Webhooks | "verify signature; dedupe on delivery id" | Callbacks are created at `/events/account/{account_id}/events/callbacks`. FreshBooks POSTs a `verifier` to the URL, and we confirm with `PUT …/callbacks/{id}` `{callback:{verifier}}`. Deliveries are **form-encoded** (`name`, `object_id`, `account_id`, `business_id`, `identity_id`) and signed with `X-FreshBooks-Hmac-SHA256` = base64 HMAC-SHA256 of the Python `json.dumps()` of the form fields, keyed with the verifier. **There is no delivery ID, and ordering and exactly-once are not guaranteed.** | **Deviation from CLAUDE.md rule 7:** with no delivery ID there's nothing to dedupe on. Each delivery is a signed *trigger*: we re-fetch the invoice/payment/client from the API and apply its current state idempotently. Invoice cache writes never replace a newer `updated` with an older one. "Job paid" side effects (stage → Paid, report release, review request) run once, gated on an atomic `paid_at is null` claim. Every delivery is still logged in `webhook_deliveries` with a random ID. Signatures are checked against every stored verifier, in both the received key order and sorted order (the docs don't pin the order). |
| Pagination | — | `per_page` max 100. `Api-Version: alpha` header on accounting calls. | As documented. |

### Behaviour
- **Draft on Delivered:** a job entering Delivered gets a FreshBooks draft invoice. This runs right away (after the stage change responds) and also in the worker every minute as a backstop.
  - **Lines:** the job's line items, else one line for the quoted amount. If there's neither, it records an error on the job plus one owner task — nothing is guessed.
  - **Notes and due date:** the invoice notes carry `ESS job ESS-YYYY-####` plus the service address. The due date comes from Settings → payment terms (default 30 days).
  - **FreshBooks client:** it uses the organization's `freshbooks_client_id`, else the contact's, else finds one by email, else creates one.
- **Never two invoices per job:** an attempt is claimed atomically (`invoice_attempt_at`, 2-minute window), so the stage-move trigger and the worker can't both create one. After a crash between FreshBooks and our DB, the retry searches that client's invoices for the job marker before creating another.
- **Only jobs delivered after connecting are auto-invoiced.** Jobs already Delivered when FreshBooks was connected may have been billed by hand, so they get a draft only via the job page's "Create draft invoice now" button.
- **Stages:**
  - An invoice that FreshBooks reports as sent/viewed/partial moves Delivered → Invoiced.
  - Fully paid moves Delivered/Invoiced → Paid, and creates a review-request **draft** text in the Outbox (when `REVIEW_URL`, a line and a phone exist) plus a task.
- **Hold report until paid:**
  - **Where the flag is set:** the effective flag is job → client organization → Settings default.
  - **What "released automatically on payment" (SPEC §6.2) means here:** payment clears the hold and creates an owner task "Paid — release the report". Nothing is emailed to the client by itself (CLAUDE.md rule 6).
  - **Where it shows:** the job page shows the hold.
- **Client import never merges anything.** Every FreshBooks client lands in a review list with a suggested match (same email → same company name ignoring LLC/Inc/punctuation → same person name). Jordan chooses Link / Create new / Ignore. When there's an organization, the link is stored on it (invoices go to the company).
- **Reports** (owner only; enforced by RLS on `invoices_cache` / `job_financials` / `payments_cache`, and the page also redirects VAs):
  - **A/R aging:** open (non-draft, non-void) invoices by client type (AIRnyc if the job is AIRnyc; Government = a GOV_AGENCY org; Management co.; otherwise Private) and days past due.
  - **Margins:** by service and by month delivered (New York time). Revenue is the invoice amount, else the quoted amount.
- **Daily digest (§9.7):**
  - **Schedule:** weekdays at `digest_time` (New York), once per day (`digest_runs` is the idempotency key).
  - **Channels:** email to the digest recipients from the default From address, plus an optional one-line SMS to the alert number.
  - **Contents:** stale jobs, lab results waiting for review, the unpaid total by age, going-cold leads (inbound more than 24h ago in the last 14 days, no reply since, no job past Qualified, not do-not-contact), and overdue tasks.
  - **Deferred sections:** open bids (Phase 5), expiring licenses (Phase 6) and compliance deadlines (Phase 6) are left out because those modules don't exist yet.

### Deferred
- FreshBooks estimates from signed proposals (optional in §6.2; proposals are Phase 4).
- Pushing CRM contact edits back to FreshBooks clients (only the link is kept).

## 2026-09-24 — Phase 4a (Compliance calendar & credential alerts)

- **No legal cycle is built in (SPEC §6.6).** `compliance_rules` starts empty, and Jordan enters each service's cycle on the Compliance page: months, lead time, notes. A rule with no month count means "set this job's next date by hand". In that case the worker creates an owner task asking for the date.
- **When a date is computed:** a job moving to **Closed** gets `next_cycle_due` = the inspection date + the rule's months, clamped to the end of the month.
  - **Inspection date:** field-complete, else delivered, else stage entry, taken as the New York date.
  - **Outreach task:** one per job, at 9 AM New York time, `lead_time_days` before the due date.
  - **Manual dates win:** a date already entered by hand is kept.
- **Once per job, and retroactive.** `jobs.cycle_scheduled_at` is claimed atomically before any task is created. Jobs whose service has no rule are left unmarked, so adding a rule later picks up jobs that were already closed. Their outreach tasks fall due immediately if the lead time has already passed.
- **Licenses:** the `credentials` table is seeded with the three licenses SPEC §4.8 names, with number and expiry left blank for Jordan. Only the owner edits them; staff can read them.
- **Subcontractor profiles:** `sub_profiles` holds trades, license numbers and the COI date. There are no rates here — they stay in `sub_costs`, which only the owner can see. Staff can edit these fields, because COIs arrive by email and a VA files them.
- **Expiry alerts:** at 60, 30 and 7 days, plus once on expiry. Each alert is recorded in `expiry_alerts` per (subject, expiry date, threshold).
  - **Late entry:** a date entered with 5 days left raises only the 7-day alert, not three at once.
  - **Renewal:** a new expiry date restarts the sequence.
- **Digest:** now includes licenses and COIs expiring within 60 days, and compliance cycles due within 60 days.
- **Deferred:** uploading the license or COI file itself. The `file_path` and `coi_path` columns exist, but the upload UI comes with the Phase 4c document work.

## 2026-09-24 — Phase 4b (AI reply drafts & call extraction)

- **API check:** `messages.parse` + `zodOutputFormat` (structured outputs) was re-checked against the current Anthropic TypeScript SDK docs.
  - **Models:** they stay in config (SPEC §9). Replies use `claude-sonnet-5` (`AI_MODEL_DRAFT`); call extraction uses `claude-haiku-4-5` (`AI_MODEL_CLASSIFY`).
  - **Thinking:** Sonnet 5 runs adaptive thinking by default, so reply drafts get `max_tokens` 4000.
- **Reply drafts (§9.2)** are made only on request: the "Draft reply with AI" button on an inbound text or email in any timeline. They always land in the Outbox as `AI_DRAFT` drafts; nothing is sent automatically.
  - **Context sent:** the contact's last 12 texts/emails/calls, the job (number, service, stage, address, schedule), and Jordan's style notes (Settings → Communications).
  - **Pricing:** it's added only when the **owner** ticks "include the job's quote". If a VA asks for it, the request is ignored.
  - **Owner-only drafts:** any draft that mentions money — the owner-approved quote, or a price the model wrote anyway (the detector is deliberately broad) — is saved `contains_pricing`, so RLS hides it from VAs. Pricing can therefore only go out with the owner as approver.
  - **Placeholders:** the model writes facts it doesn't have as `[inspection date]`. "Approve & send" refuses an AI draft until those are filled in.
- **Call extraction (§9.3):** the worker runs it on calls with a transcript from the last 3 days, so enabling it doesn't create tasks for stale calls. Each call is extracted once (`activities.ai_extracted_at` claim).
  - **Follow-ups:** become `CALL_AI` tasks. Quo's own next steps are passed in, so they aren't duplicated.
  - **Contact details:** the caller's name and email only **fill blanks** on the contact.
  - **Address and service:** shown on the call. Staff create the property or job; the AI never creates jobs.
- **AIRnyc (CLAUDE.md rule 5).** Both features use the guarded wrapper: blocked while `airnyc_ai_allowed=false`, and redacted when allowed.
  - **New rule:** redaction can only remove names it knows (the linked case's member and guardian, and the contact's name). If an AIRnyc message or call has **no** known names, it is **not sent at all**, even when AIRnyc AI is allowed. This was found by a test where an unknown caller's name would otherwise have reached the model.
  - **Sealed-call output:** extraction on sealed calls stores only urgency and a follow-up count on the row, and its tasks carry no call content.
  - **Sealed transcripts:** these are flagged when they arrive (`ai_classification.sealedTranscript`), so the worker doesn't have to decrypt calls just to check whether a transcript exists.
- **Report drafting (§9.5)** is part of 4c, because it writes into the DOCX templates.

## 2026-09-24 — Phase 4c (Documents: templates, quote builder, sub copies, report drafting)

- **Templates:** docxtemplater 3.71 with PizZip.
  - **Which file is used:** Jordan's files in `/templates` (`ESS_Proposal.docx`, `ESS_Report.docx`) win. Until they exist, generated **placeholder** templates in `/templates/placeholder` are used. These carry a red "PLACEHOLDER TEMPLATE" banner, and bracketed slots for ESS's terms, limitations language and license numbers; no legal wording was invented. The tags they use are listed in the RUNBOOK.
  - **Missing values** render as a visible `[tag]`.
  - **Photos:** docxtemplater's image module is paid, so photos are embedded by a small helper. It adds the media, relationships and content types, and fills a `{@photo_log}` tag.
- **Quote builder (§10):**
  - **Pricing rules:** `pricing_rules`, one per service, owner-only and audited. A rule sets the base price, an included sq ft plus a per-sq-ft rate above it, included samples plus a per-sample rate above them, a minimum, and the default proposal scope. The rules start **empty**, and Jordan enters his prices on Settings → Pricing. With no rule, only lines entered by hand are priced.
  - **Building a quote** replaces the job's line items and quoted total; the inputs are kept in `job_financials.quote_inputs`.
  - **Sub quotes:** compared side by side from `sub_costs` (owner-only), with ESS margin per option. "Use this sub" sets the job's subcontractor and sub cost.
- **Proposal:** a Word file from the ESS template, with a **client-signature-only** block. It's stored in the owner-only `job-files-pricing` bucket, marked `contains_pricing`, and not copied to Drive.
- **Sub copy (§10):** made from a Word report and applied to the WordprocessingML itself.
  - **Removed:** whole sections under headings about price, fees, costs, invoices, payment, funding, terms, signatures or consent, plus single lines and table rows that mention money, funding, deposits, Medicaid/SCN, signatures or consent. Header and footer lines are filtered too.
  - **Kept:** photos and everything else.
  - **Release check:** the result's full text, including footnotes, is scanned for `$`, price, cost, invoice and funding. **Any hit means nothing is saved,** and Jordan sees the offending lines. Removing too much is the chosen failure mode.
  - **Bug found in testing:** text from adjacent table cells was run together, so "Fee" + "Amount" read as "FeeAmount" and escaped word matching. Paragraphs are now space-separated.
- **Field data:** a card on the job page for areas, observations, readings and photos with captions. Photos are JPEG/PNG up to 15 MB, stored in `job-files`, and served through signed links. It's mobile-friendly, including the camera capture hint.
- **Report drafting (§9.5):** "Draft report with AI" uses `claude-opus-5` (`AI_MODEL_REPORT`).
  - **What the model gets:** field data, photo captions and sample data — never prices or the client's name.
  - **What it writes:** five fixed sections (summary, scope, observations, lab results, recommendations). It must not invent facts or state legal requirements; gaps are marked `[Jordan: …]`.
  - **The output:** a DRAFT report document carrying an "AI DRAFT — not for release" notice, a skipped section left visibly as `[Jordan: section not drafted]`, and an owner review task listing the open questions.
  - **AIRnyc:** jobs are gated like the other AI features, including the no-known-names block.
- **Deferred:** uploading license and COI files; Drive copies of generated drafts (drafts stay in the CRM until Jordan finalizes them); FreshBooks estimates from signed proposals (optional in §6.2, and naturally follows DocuSign in 4d).

## 2026-09-24 — Phase 4d (DocuSign, Titan calendar)

### API verification
| Item | Spec said | Docs said (checked 2026-09-24) | What we did |
|---|---|---|---|
| DocuSign auth | OAuth | For one system account, DocuSign recommends **JWT Grant**: no refresh tokens, 1-hour access tokens, one-time consent with scope `signature impersonation`. Authorization Code refresh tokens rotate and last about 30 days (with `extended`). | JWT Grant: an RSA key in env and the token cached in memory. Settings → "DocuSign consent" opens the one-time consent page. |
| Hosts | — | `account-d.docusign.com` (demo) and `account.docusign.com` (production, only after the **Go-Live review**, which needs a paid account). The API host comes from `userinfo` `base_uri`. | `DOCUSIGN_ENV` selects the host. The base URI is cached per process. |
| Envelope | "send proposals for signature" | `.docx` is accepted and converted to PDF. `status:"sent"` sends it. Tabs can be placed by anchor text. `emailSubject` is at most 100 characters. | The proposal DOCX is sent as-is. Signature and date tabs anchor on hidden `\ess_sign\` and `\ess_date\` markers in the template. |
| Webhook | "envelope completed" | Envelope-level `eventNotification` (JSON SIM) needs `eventData.version:"restv2.1"`. **`eventData.format` is reserved** — not sent. HMAC works only after Connect keys are created in eSignature Admin (**not via API**). Listeners must be HTTPS, answer 200 within 5 s, and expect retries (5 min … then daily for 15 days). | The webhook is attached only when the site is HTTPS **and** HMAC keys are configured. Without them there is no unverifiable listener; use "Check signature status". The route acknowledges immediately and processes after the response (`after()`). The worker retries unprocessed deliveries for 3 days. |
| Dedupe | "dedupe on delivery ID" (rule 7) | **Connect sends no delivery ID**, and there is no ordering guarantee. | Deviation from rule 7, as with FreshBooks: dedupe on SHA-256 of the raw body, and every delivery **re-reads the envelope** (`GET /envelopes/{id}`). The signed copy is attached exactly once, claimed on `documents.signed_document_id`. A late "completed" while DocuSign still says "delivered" changes nothing. |
| Signed file | "attach signed PDF" | `GET …/documents/combined?certificate=true` returns one PDF including the certificate of completion. | Stored in the owner-only bucket as a new `PROPOSAL`/`SIGNED` document. The job moves to Signed from Lead, Qualified or Proposal Sent. |
| Polling | — | At most one status GET per envelope every 15 minutes, or Go-Live review may fail. | No automatic polling. The manual "Check signature status" button calls it only on request. |
| Titan CalDAV | "confirm the CalDAV URL in Titan settings" | Titan's help center ("Configure CalDAV") gives `https://dav.titan.email`. EU accounts use `dav-eu.titan.email`; GoDaddy "Professional Email" uses `dav.myprofessionalmail.com`. Auth is HTTP Basic with the mailbox and its password (an app password if 2FA is on), with "Enable Titan on Other Apps" turned on. Collections are `/principals/<email>/calendar/<id>/`, and `/.well-known/caldav` is 404. There is no REST calendar API and no CardDAV. The URL is **not** shown in Titan settings. | Discovery starts at `/principals/` (tsdav), or the collection is pinned with `TITAN_CALDAV_CALENDAR_URL`. Events are written with `PUT <collection>/ess-<jobId>.ics`, an idempotent upsert. **Not yet verified with an authenticated write against Jordan's mailbox** — do that once on setup (RUNBOOK). |

### Behaviour
- **Sending for signature** is an explicit owner action per proposal (the approval under rule 6). The signer's name and email default to the job's contact. The job moves to Proposal Sent, and the timeline records the send.
- **Declined or voided** envelopes create one owner task, and the proposal can be sent again.
- **Titan calendar:** every scheduled, open job has one event. The UID is the job, the duration is 2 hours, and the location is the address. The description has the service, job number, client and phone, plus a CRM link.
  - **No attendees or organizer**, so Titan never emails anyone.
  - **AIRnyc jobs** show only the case reference and address; no member name or phone.
  - **Updates:** an event is rewritten only when its content changes (hash), with SEQUENCE bumped. It is deleted when the job is unscheduled, Lost or archived.
  - **Errors** are kept on the job (`calendar_error`).

## 2026-09-24 — Phase 5 (Growth)

**Scope confirmed with Jordan:**
- **Skipped:** AIRnyc modes 2–4 (AIRnyc hasn't approved a connection method) and CityWatch.
- **Route planning:** the free, approximate version.
- **Bid sources:** NYS Contract Reporter, NYC PASSPort / City Record, and county sites.

### Bids (5a, 5b)
- **Bid records:** `bids` follows SPEC §8, plus source, external ID, site visit, scope and the go/no-go result.
  - Staff work bids; only the owner deletes them or records the **decision**.
  - The AI only recommends. A no-go closes the bid as No Bid; a go moves it to Drafting.
- **Go/no-go (§9.6):** the RFP PDF goes to the model as a document block (`claude-sonnet-5`, `AI_MODEL_BID`), together with ESS's credentials list (number, issuer, expiry).
  - **Extracted:** deadlines (as New York time), required certifications, insurance, scope, submission items, and a checklist marked MET, GAP or UNKNOWN.
  - **Checklist rule:** MET only when a listed, unexpired credential covers the requirement.
  - **Existing data:** fields someone already filled in are never overwritten.
  - **Deadline tasks:** created once each — questions (2 days before), site visit, and bid due (3 days before).
  - **PDF guard:** the AI wrapper now refuses any PDF on an AIRnyc-linked call, because PDFs can't be redacted.
- **Sources (checked live, 2026-09-24):**
  | Source | Finding | What we did |
  |---|---|---|
  | NYC City Record Online | Open dataset `dg92-zbpx` (DCAS, updated daily; it occasionally pauses for several days). Solicitations are `section_name='Procurement' AND type_of_notice_description='Solicitation'`. Dates are floating local times. | Pulled every 6 h with a **14-day look-back** (so pauses don't lose listings). SoQL `LIKE` pre-filters on keywords; a word-boundary check keeps only true matches ("lead" but not "leadership"). Closed listings are skipped. Dedupe on `request_id`. A live query returned NYCHA asbestos, Parks industrial hygiene and EDC on-call hazmat listings. |
  | NYC PASSPort | Public browsing, but `robots.txt` disallows all, and there's no API. Its RFx are advertised in the City Record. | Covered by the City Record. PASSPort's vendor digest emails are handled like any other alert email. |
  | NYS Contract Reporter | No API, feed or open dataset. The **terms forbid copying without written permission**. A free account gets daily e-Alerts (the "Environmental" category plus keywords). | No scraping. **E-Alert emails** are parsed. |
  | Counties | Nassau (Oracle APEX board plus vendor portal emails), Suffolk (Bonfire plus the Procurement Announcement System, which requires login), Westchester/Rockland (BidNet Direct; email matching is a paid tier). None has a public API or RSS. | Their **alert emails** are parsed. |
- **Alert emails:** emails the triage step tags `BID_NOTICE` go through one Haiku extraction each, since one e-Alert can list many ads. Solicitations that are relevant and still open become Watching bids.
  - **Dedupe:** on (source, solicitation number), or on a hash of agency and title when there's no number.
  - **Once per email:** `activities.ai_extracted_at`, limited to the last 3 days.
- **Keywords** are editable on the Bids page (owner). The defaults cover ESS's services.

### Subcontractor portal (5c)
- **Enforced in Postgres, not the UI (CLAUDE.md rule 4):**
  - A SUB user is linked to one subcontractor organization (`profiles.org_id`). The owner sets this in Settings → Team, and a Sub role without an organization is refused.
  - SUB has **no policy on any table**. Everything it sees comes through two views, filtered by `current_sub_org()`:
    - **`sub_portal_jobs`:** job number, service, stage, schedule, and the property address — only for jobs whose `sub_org_id` is theirs and that aren't Lost or archived.
    - **`sub_portal_documents`:** `SUB_COPY` documents that are **not** `contains_pricing`, stored in `job-files`, and **released** (status FINAL or SENT — the owner sets that on the job's document list).
  - So pricing, client billing, contacts, consent forms, notes and other subs' jobs can't be reached even with a hand-made query. Tests check every table.
- **Downloads:** `/portal/documents/[id]` checks the view under the sub's own identity, then mints a 60-second signed link. Storage itself grants SUB nothing.
- **Routing:** SUB users who reach staff pages are sent to `/portal`.

### Campaign attribution and the web lead form (5d)
- **Attribution is first-touch.** A contact's `campaign_id` is set only when the contact is created. Leads and jobs made from that first touch carry `jobs.campaign_id`. There are three entry points:
  1. **QR codes:** `/q/<slug>` counts an anonymous scan (`campaign_events`, with no IP or device data) and redirects to the campaign's landing page with `utm_campaign=<slug>&utm_medium=qr`.
  2. **Dedicated Quo number:** a brand-new caller or texter on a line that a campaign lists as its `quoNumber` is credited to that campaign.
  3. **Landing page / web form:** the form's `campaign` field (utm_campaign or QR name) is matched case-insensitively to a campaign.
- **`/api/leads` (public)** creates or reuses the contact (by email, then phone), resolves the property with GeoSearch when possible (else keeps the typed address), and creates a Lead job, a task, and a **draft** NEW_LEAD_ACK text. Nothing goes out unless `auto_send_sms` is on (rule 6).
  - **Abuse controls:**
    - Browsers must come from `LEADS_ALLOWED_ORIGINS`; server-to-server posts need `LEADS_API_KEY`.
    - A honeypot `website` field.
    - A 20 KB body limit.
    - A global cap of 30 submissions per 10 minutes.
    - The same person resubmitting within 10 minutes is ignored.
  - **Plain HTML forms** can redirect back to a thank-you page, but only on an allowed origin.
- **Results:** scans, leads, jobs and won jobs are visible to staff. Revenue (invoice amount, else quote) and cost come from owner-only tables, so under a VA's RLS they are `null`. They're never derived from anything a VA can read.

### Natural-language search and route planning (5e)
- **"Ask the CRM" (§9.6).** The question plus a **curated catalog** of tables and columns goes to `claude-sonnet-5`, which returns one SELECT. **No row data ever reaches the model;** results go straight to the screen. The query then passes four layers:
  1. **Validator:**
     - SELECT/WITH only, as a single statement, with no comments.
     - No write or DDL keywords (including SELECT INTO and data-changing CTEs).
     - No `pg_*`, `information_schema`, `auth.`/`storage.`, `set_config`/`current_setting` or `dblink`.
     - No `*` projections, no encrypted/raw/message-body columns, and only catalog tables.
  2. **Run as the asking user**, so RLS applies. The catalog also hides owner-only money tables from a VA's prompt.
  3. **`transaction_read_only = on`** — writes fail even if something slips past the validator (tested).
  4. **`statement_timeout = 5s`**, and results are capped at 200 rows.
- **Route planning (§10, free version).**
  - **Ordering:** the day's scheduled jobs are ordered as a round trip from the office (47-58 43rd St; coordinates from GeoSearch) — nearest neighbour, then 2-opt, which matches the brute-force optimum in tests.
  - **Drive times** are estimated as straight-line distance × 1.4 at about 12 mph, plus 5 minutes per stop to park.
  - **"Open in Google Maps"** uses the public directions URL (no API key or cost).
  - **Suggestion only:** it never reschedules anything or tells clients.

### Read-only MCP server (Phase 5f)

- **Verified against:** MCP spec revision 2026-07-28 and the official TypeScript SDK
  `@modelcontextprotocol/server@2.1.0` (package docs and type definitions, Sept 2026). The SDK's
  `createMcpHandler(factory)` serves the 2026-07-28 per-request protocol and, by default, falls back to
  stateless serving for 2025-era clients, so current Claude Code and claude.ai connectors both work.
  The handler does no auth or Origin checks itself; per the SDK docs we put `originValidationResponse`
  and `requireBearerAuth` in front of it. The SDK's bearer gate rejects tokens without `expiresAt`, so
  the verifier sets a 5-minute expiry. That's fine because every request is checked against the database again.
- **Auth: personal access tokens, not OAuth.** Staff create tokens in Settings → Claude access. Each token
  is 32 random bytes, shown once and stored as SHA-256, and can be revoked. Claude Code sends it as
  `Authorization: Bearer`. claude.ai custom connectors accept a static header too. A full OAuth
  authorization server is out of scope for a one-owner firm; we can revisit if more staff use it.
- **Every tool runs as the token's user under RLS** (`runAsUser`), so a VA's token never returns pricing,
  invoices or A/R. SUB and unassigned users can't hold tokens (the RLS policy and the verifier both check this).
- **Curated tools, no free SQL.** Tool results go straight to an AI, so the tools are fixed, read-only
  queries: search_jobs, get_job, search_contacts, property_violations, list_tasks, pipeline_summary. All
  are annotated `readOnlyHint`. Nothing can be written or sent through them.
- **AIRnyc is always excluded**, regardless of `airnyc_ai_allowed`. AIRnyc jobs, tasks linked to AIRnyc
  cases, contacts tied to AIRnyc jobs or sensitive activities, and properties with AIRnyc jobs are filtered
  out in every query. Counts in the pipeline summary are the only aggregate that includes them.
- `/api/mcp` is public in the proxy (like the webhooks) because the Supabase session cookie doesn't
  apply; the route verifies the token itself.

## 2026-09-25 — Phase 6 (Hardening, SPEC §13)

Scope was confirmed with Jordan: the §13 items (the spec had no Phase 6), plus Sentry for error tracking.

### Owner two-step sign-in (6a) — REMOVED 2026-09-25

- **Removed at Jordan's request** ("we don't have that important information"). Migration 0026 restores the plain `current_app_role()`; the /mfa and Sign-in security pages are gone. The notes below are kept for history.

- **Verified against:** `@supabase/auth-js` 2.117 (installed type definitions and their inline docs):
  `mfa.enroll({factorType:'totp'})` returns an SVG QR code and a secret, `mfa.challengeAndVerify`
  upgrades the session to `aal2` and signs out other sessions, and `listFactors().totp` lists only
  verified factors. The JWT carries `aal`. Hosted Supabase enables TOTP by default; for local work
  we turned it on in `supabase/config.toml`. Recovery codes exist but are experimental and need a
  server flag, so we don't rely on them.
- **Enforced in the database.** `current_app_role()` (migration 0023) returns no role for an OWNER
  whose JWT says `aal1`, so every RLS policy denies them until the code is entered. It's not only a
  page redirect. The app mirrors this: `getCurrentUser()` reports `role: null` plus `mfaPending`, and
  `requireStaff` sends them to `/mfa`. Owner-only route handlers that check `user.role`, and some
  that use the privileged connection (FreshBooks connect, DocuSign consent), deny them too.
- Claims with no `aal` (the worker's and MCP's synthetic claims, tests) are unaffected.
- **Owner only.** VAs and subs don't need it. An optional second step wouldn't be enforced, because
  Supabase doesn't put "has a factor" in the JWT, so we didn't offer one.
- **Recovery.** Settings → Sign-in security lets the owner add a second authenticator. The last one
  can't be removed. If every device is lost, see RUNBOOK.

### System health page (6b)

- **Dead letters.** Verified against pg-boss 12.34 (installed types): a queue created with `deadLetter`
  moves a job there after its last retry. `findJobs(queue)` lists them, and each job carries
  `sourceName`/`sourceId`/`sourceRetryCount`. `redrive(queue, {ids})` sends one back to its original queue,
  and `deleteJob` dismisses it. The error message is read from the original failed job's `output`.
  The web app's pg-boss client runs with `supervise/schedule/migrate: false`, because the worker owns
  maintenance. A test fails a real job, lists it, retries it and dismisses it.
- **Worker status.** Every timer task in the worker records its last success or failure in
  `worker_status` (owner-read only, because error text can mention clients). A 1-minute heartbeat task
  shows whether the worker is running at all. A task counts as stalled after 3 missed intervals.
- **Integration health** is computed from data we already keep: webhook deliveries (errors in the last
  24 h), IMAP sync state, FreshBooks token refresh time, and failed AI calls.
- **Audit coverage.** The audit triggers from Phase 1 already cover every money table. A test now fails
  if any table with an amount/cost/paid/outstanding/margin column lacks the trigger, so new money tables
  can't slip through. `ai_calls` and `settings` are excluded: they hold API spend and the AI cost cap,
  not client money.

### Weekly export to Google Drive (6c)

- **Verified against:** Google Drive API v3 docs (Sept 2026).
  - `name contains 'x'` is **prefix** matching for names.
  - `orderBy=createdTime desc` is a valid sort.
  - Trashing is `files.update` with `{trashed: true}`, and trashed files are deleted after 30 days.
  - Uploads reuse the existing multipart upload.
- **What's exported:** one `.zip` of CSVs (one per table) every Sunday at 2:00 AM New York, named
  `ess-crm-export-YYYY-MM-DD.zip`, in `GOOGLE_DRIVE_EXPORT_FOLDER_ID`. The newest 12 are kept; older
  ones go to the Drive trash.
- **Retries:** it's a pg-boss job, so it retries three times and then shows up under Failed jobs
  on /admin. Each run is also recorded in `worker_status`.
- **Tables:** every table except credentials and plumbing (FreshBooks tokens, MCP token hashes,
  webhook payloads, worker and mail sync state). New tables are included automatically.
- **Encrypted data:** AIRnyc member fields are exported as stored, i.e. encrypted. The key is never in the export.
- **Spreadsheet safety:** CSV cells that a spreadsheet would run as a formula get a leading apostrophe.
  Negative numbers are left alone.
- **Purpose:** this is a readable copy that doesn't depend on us. Full restores still come from
  Supabase's daily backups.

### Error tracking with Sentry (6d)

- **Verified against:** the Sentry Next.js manual setup guide (Sept 2026) and the installed
  `@sentry/nextjs` 11.0 / `@sentry/node` 11.0. The peer range includes Next 16.
- **Differs from the guide:** in v11, `withSentryConfig` is exported from `@sentry/nextjs/config`, not the
  package root. Importing it from the root fails at build time.
- **Setup:** `instrumentation.ts` (server/edge init plus `onRequestError = captureRequestError`),
  `instrumentation-client.ts` (browser init plus `onRouterTransitionStart`) and `app/global-error.tsx`.
  The worker uses `@sentry/node` and reports every failing timer task.
- **Off by default.** `enabled` is false without a DSN. Source maps are uploaded only when
  `SENTRY_AUTH_TOKEN` is set.
- **Privacy (rules 4 and 5):** pricing and AIRnyc data must not leak through error reports.
  - No session replay: it records screens that show prices and member details.
  - No request bodies, cookies or headers (user-agent aside), and no default PII.
  - The user is reduced to their id.
  - Query strings are dropped from URLs and breadcrumbs.
  - Emails, phone numbers and dollar amounts in messages are masked. A test runs the real SDK against a local
    server and checks the sent payload.
- **Errors only.** `tracesSampleRate: 0`, which keeps us on the free plan.

### Mobile pass (6e)

- **Check:** a browser script loaded 30 core screens as the owner at 390×844 (iPhone size). It flagged
  any page wider than the screen and any element past the right edge (tables scroll inside their own
  box and are allowed). None were found.
- **Fixes:**
  - The mobile nav pill row now scrolls to the current page, so pages near the end of the row, like
    Route, still show where you are.
  - Two leftover "Phase 2" labels on screen were reworded.
  - The unbuilt AIRnyc email mode is now disabled in the settings dropdown.

## 2026-09-25 — UI redesign (navigation, dashboard, job page, review queue, settings)

Layout and usability only: no schema changes, and RLS and the approval rules are unchanged. Behaviour
changes worth knowing:

- **Settings save one section at a time.** `saveSettings` now requires a hidden `section` field and
  writes only that section's columns (`lib/settings/form.ts`). Before, the whole settings row was
  written from one form, so a form holding a single section would have switched every other checkbox
  off. Unit tests cover this.
- **A failed Outbox send can be discarded.** `discardMessage` now accepts FAILED as well as DRAFT.
  It still never sends anything.
- **"Accept suggestion" in Inbox review** files the message with the AI's category, plus a job only when
  a `job_match_hints` entry is an exact job number, or is an address fragment with a house number that
  matches an open job (`suggestJob`). A person still clicks. Nothing is filed automatically.
- **⌘K search** runs under the user's RLS. It matches AIRnyc cases by case ID only and never searches
  member fields, which are encrypted anyway.
- **Nav counts:** the Tasks badge counts my and unassigned tasks due today or overdue. Inbox review
  and Outbox count items waiting on a person.
- **Checked in a real browser:** the built app was run against the local test database, with a stand-in
  for Supabase auth, to click through filing, approving, marking lost, moving on the board, completing
  tasks, saving settings and ⌘K. Two bugs found this way are fixed. Outline-style links had lost
  their border across the app (`buttonVariants` didn't merge classes). The board's Move menu crashed
  (Base UI requires a menu label inside a group).

## 2026-09-27 — Phase 7a: invoice history, setup checklist, AI hidden when off, backups

- **FreshBooks invoice history → past jobs.** FreshBooks API checked on 2026-09-27:
  `GET /accounting/account/{id}/invoices/invoices?page&per_page&include[]=lines` and
  `GET …/payments/payments?page&per_page`. Every invoice is cached. Every sent, non-deleted invoice becomes a job:
  - Job number `FB-<invoice number>`, so imports don't use up the ESS-YYYY-#### counter.
  - Stage **Closed**, on the building and client of its FreshBooks client (`freshbooks_clients.property_id`).
  - Service type read from the line items. When none matches, it's a mold assessment and the job notes say it was guessed.
  - Kept quiet on purpose: a terminal stage, so never "stale". `paid_at` is set for paid invoices, so there's no
    review-request draft. `cycle_scheduled_at` is set, so a compliance rule added later doesn't create a task for
    every old job.
  - Drafts and deleted invoices get no job.
  - The import runs in the worker, because it can take longer than a web request allows. Settings → FreshBooks sets
    `history_requested_at`, and the worker claims the request with one conditional update.
- **Weekly export goes to Supabase Storage when Google Drive isn't configured.** SPEC §13 said Drive; ESS uses
  Synology, not Drive.
  - The zip goes to a private `backups` bucket with no Storage policies. Only the service role can reach it: the worker,
    and an owner-only download route that writes an audit row.
  - The last 12 are kept.
  - The worker makes the first export right away if none exists.
  - Syncing a copy to Synology is left for the Synology integration.
- **AI features are hidden while `ANTHROPIC_API_KEY` isn't set:**
  - Ask the CRM in the nav and the ⌘K fallback.
  - The AI triage fields, AI spend and the AI budget link in settings.
  - The draft buttons were already gated.
  - Nothing is removed; setting the key brings it all back.
- **Google Drive settings are hidden** unless Google credentials are set.

## 2026-09-28 — Phase 7c: schedule calendar

- **`/schedule` has week and day views in New York time.** Weekends only take a column when something is booked on them.
  - Drag a job from "To schedule" onto a time slot to book it.
  - Drag a booked visit to move it.
  - Click a visit, or a job's book button, to set the day, start time, length and who's going. This works on phones and with a keyboard, where drag-and-drop doesn't.
- **Visit length is now per job:** `jobs.duration_minutes`, migration 0030. When it's empty the visit is 2 hours, the old fixed length. The Titan event's end time follows it.
- **Booking moves the stage only one step:** a job moves to the next stage only when that stage is the "scheduled" one (Signed → Scheduled, Consent → Assessment scheduled, Signed → Site visit). A lead or a job with a proposal out keeps its stage. Taking a visit off the schedule never moves the stage back.
- **Titan sync is unchanged.** The worker copies scheduled jobs to the Titan calendar every 5 minutes with no attendees, so nobody is ever invited or notified. A visit that failed to sync shows a warning on the calendar.
- **Phone tab bar:** Schedule replaces Route. Route is still in More, and linked from the day view.

## 2026-09-28 — Phase 7d: quote editor, pipeline board, follow-ups, win/loss

- **Quote editor.** The Money tab replaces the "Description | qty | price" text boxes with an editable table.
  - **Price it** fills the table from the pricing rule, using the sq ft and samples entered. Lines added by hand are kept.
  - **Add from price list** adds any other service's base price as a line. Per-unit work (lead XRF per apartment) is just quantity × unit price.
  - Totals and margin update live.
  - One `saveQuote` action stores the lines, the total (the sum of the lines), costs, scope, validity and the hold-report choice. It's owner only.
  - The old `saveFinancials` / `buildQuote` actions are removed.
  - Pricing settings now show each service's history from the imported jobs: count, median, middle half, and the most common line price.
- **Pipeline board.**
  - Won / lost in the last 30 days.
  - Win rate over 90 days.
  - Open value in the sales stages (owner only; `job_financials` RLS gives a VA nulls).
  - Each card shows its value (owner), a last-contact dot (green under 2 days, amber under 7, red after), a count of outbound touches, and the next open task.
  - Sort by newest, longest in stage, longest since contact, or value.
  - A "Mine" filter.
- **Won and lost definitions.** "Sales stages" are the stages before Signed. Won = moved from a sales stage to a later one, not Lost. Lost = marked Lost. Jobs that never started in a sales stage (imported history) aren't counted.
- **Proposal follow-ups** (settings `follow_up_enabled` and `follow_up_days`, migration 0031; default on, days 3 and 7).
  - What triggers one: a job in Proposal sent with no inbound call, text or email (on the job or from its contact) since it got there.
  - What it creates: a follow-up DRAFT (text if there's a mobile number and a line, else email) and an owner task at each step.
  - When it runs: only during business hours.
  - What's excluded: AIRnyc and do-not-contact.
  - Nothing is sent unless auto-send is on (CLAUDE.md rule 6).
  - Wording is in two new editable templates: `PROPOSAL_FOLLOWUP` and `PROPOSAL_FOLLOWUP_EMAIL`.
  - Steps are counted by follow-up tasks since the stage started, so moving back to Proposal sent starts over.
- **Reports → Win / loss.** Leads from the last 12 months by source and by service: won, lost, open, win rate, days to win. Also a count of loss reasons.
- **Not built.** Housecall Pro-style contact-attempt stages (1st/2nd/3rd contact). The touch counter and the last-contact dot cover the same need without adding stages. Ask Jordan before adding stages.

## Titan calendar on the schedule (2026-09-28)

- **Read live, not stored.** `/schedule` reads the Titan calendars over CalDAV each time it loads (8 s timeout). If Titan is slow or down, the page still loads with a note instead of the events. Titan events are never copied into our database, so they can't go stale and there's nothing to sync back.
- **Titan ignores CalDAV `expand`.** Verified 2026-09-28: with `<C:expand>` the REPORT returns objects with no VEVENTs. So we fetch the raw objects for the time range and expand repeats ourselves with `ical.js` (RRULE, EXDATE, edited occurrences via RECURRENCE-ID, cancelled occurrences, per-event TZID; `lib/calendar/read.ts`).
- **CRM visits aren't shown twice.** Events whose UID ends `@crm.ess-nyc.com` are the CRM's own copies and are left out; the schedule already shows those as jobs.
- **Read-only.** The CRM never edits or deletes Jordan's own Titan events. Clicking one shows its details and says to change it in Titan.
- **Settings → Titan calendar** (owner, migration 0032: `settings.calendar_write_url`, `settings.calendar_hidden_urls`).
  - Pick which calendars show on the schedule. On the page itself, the calendar chips hide or show a calendar for that visit only.
  - Pick which calendar CRM visits are written to. Until one is picked, the old rule applies: `TITAN_CALDAV_CALENDAR_URL`, then `TITAN_CALDAV_CALENDAR_NAME`, then the first calendar Titan lists (jordan@ess-nyc.com).
  - Changing the write calendar deletes the CRM's copies from the old calendar and lets the worker write them to the new one on its next run (5 min).
- **VAs see Titan events on the schedule** (they already see the schedule). Titan events are Jordan's own calendar, not pricing or AIRnyc records. A calendar Jordan doesn't want VAs to see can be unticked under "Show on schedule".
- **Web needs `TITAN_CALDAV_ENABLED=true` too**, not just the worker, since the page reads Titan directly.

## Inbox review looks like an email (2026-10-01)

- **Layout.** Mail-app style: message list on the left (sender, subject, preview, time, paperclip), the open message on the right. On a phone it's the list, then the message with a back button. `?id=` opens a message. `at` is its place in the list, so after it's filed the next one opens, like archiving. J/K move, A accepts the suggestion, / finds a job.
- **Original HTML is kept** (`activities.body_html`, migration 0033) and shown in a sandboxed iframe.
  - The HTML is cleaned with `sanitize-html` every time it's shown (`lib/mail/render.ts`): no scripts, forms, iframes, event handlers or `javascript:` links.
  - The iframe has no `allow-scripts`, and a CSP inside it (`default-src 'none'`) blocks fetches. `allow-same-origin` without scripts only lets the page measure the email's height. Links open in a new tab.
- **Remote pictures** load automatically only when the sender is a CRM contact. For anyone else there's a "Show pictures" bar, as in Gmail and Outlook, because they can be tracking pixels. `cid:` pictures (signature logos) weren't stored, so they're dropped.
- **Plain-text emails** get clickable links, and the quoted thread ("On … wrote:", Outlook "From:/Sent:", `>` lines) folds behind "•••".
- **Sender names.** Ingest used to save the From/To/Cc headers as the text "[object Object]". It now saves readable headers plus `raw.email` (`{from, to, cc}` with display names).
- **AIRnyc mail.** Its HTML is never stored. Its subject is no longer saved in plain headers (before, the encrypted subject was also saved in plain text in `raw.headers.subject`; checked 2026-10-01, no production rows were affected).
- **Backfill.** On connect, the mail worker finds older imports (last 120 days, non-AIRnyc) in the mailbox by Message-ID. It lists envelopes since the cutoff in every folder except Drafts, Trash and Junk included (mail is usually moved out of INBOX soon after it arrives, often to Trash) and matches them here, because Titan returned nothing for `SEARCH HEADER Message-ID`. INBOX is reselected afterwards. It adds their HTML and sender names. Ones not found anywhere are marked `raw.backfill = "missing"` and keep the text view.

## 2026-10-01 — ESS usability pass

- Daily navigation now starts with Today, Jobs, Clients & properties, Messages, and Calendar. AIRnyc
  and Bids remain workspaces; additional tools and owner administration are expandable groups.
  Existing routes and role restrictions remain intact. People/Companies/Properties have shared tabs.
- Jobs defaults to List. Board is explicit (`view=board`), resets list-only filters, and paging keeps
  Mine and active filters. Job rows lead with address/unit, including on phones, and show the next task.
- Intake separates the request from optional assignment and administrative fields. Closed details
  still submit their controls. Client pickers keep inline creation and inference; a cross-company
  contact produces a nonblocking warning rather than silently changing valid relationships.
- Overview has a next-task panel. Doing the task and recording its status are separate. Blockers
  appear in visible text with a link to their fix. Close is offered after Paid/Agency Response;
  Lost and Next Cycle Scheduled remain deliberate choices. No new stage rules or migrations.
- Workflow history is collapsible. Existing tab keys remain unchanged while labels become Visit &
  samples, Report & documents, Activity, and Proposal & billing. The financial Reports route is
  labeled Business analytics. Messages uses Incoming and Drafts & approvals consistently.
- Field readings use labeled rows and areas use one line per area. The server validates structured
  JSON into the existing data shapes; legacy delimiter forms still work. Commas and pipes in area
  names/notes are preserved. No schema change or data migration.
- Field labels associate with standard controls and searchable pickers; hints use aria-describedby.
- Today prioritizes the attention queue above totals. Lab/invoice attention items link directly to
  the relevant job tab. The task badge uses the same New York calendar-day cutoff as the dashboard.
- Report copy distinguishes document status from the workflow delivery timestamp. Delivered still
  triggers the existing invoice processing, including invoice emails when the existing automatic
  invoice-sending setting is enabled. This pass does not change that business rule or approval settings.
- Validation: full ESLint; production build (including TypeScript); 134 tests passed, 170 skipped.
  Database suites requiring TEST_DATABASE_URL were unavailable. An isolated browser fixture used
  real UI components with fictional data and stubbed actions to inspect desktop/phone layouts,
  intake inference, label association, blocked-step links, and adding/removing reading rows.
  The fixture is outside the app and does not introduce an authentication bypass or production route.

## 2026-10-05 — Usability release validation

- Integrated the latest default branch's mail backfill changes, keeping its complete worker implementation and the Messages heading.
- All 313 tests passed across 41 files, including the previously skipped database suites, against a disposable local Postgres 17 cluster. The test database was stopped after the run; no ESS data was used.
- Full ESLint and the production Next.js build, including TypeScript, passed after integration.
- The locked dependencies passed the package release-age check; the local installer still reports its existing ignored build-script policy. No dependency or package policy changes were committed.
- Authenticated browser workflow review still requires sign-in to the branch preview. The pull request remains a draft until that review is complete.

## 2026-10-05 — On-demand Quo call details

- Owner-only call timeline control retrieves recordings, voicemail, summary, and transcript on demand via the documented v1 GET endpoints: `/v1/call-recordings/{callId}`, `/v1/call-voicemails/{callId}`, `/v1/call-summaries/{callId}`, `/v1/call-transcripts/{callId}`. Sources: https://www.quo.com/docs/mdx/api-reference/calls/get-recordings-for-a-call and the related call API pages (checked October 5).
- These REST resources use `status`, unlike the dated webhook payload's `processingStatus`; no webhook format change was made.
- Every fetch checks owner role and CRM activity visibility under RLS, writes a READ audit entry, and ends the database transaction before provider GET requests. AIRnyc flags, lines, case associations, and AIRnyc jobs block the fetch. Summaries/transcripts respect the existing feature switch.
- Audio and transcript details stay in the current browser view. No recordings, signed URLs, or new transcripts are persisted; no follow-up tasks, messages, or contact updates are produced. Audio uses `preload="none"` and HTTPS URLs without embedded credentials.
- Individual missing, forbidden, unauthenticated, processing, or failed resources display a section-specific explanation. Requests bypass cache; API errors omit provider response bodies.
- Validation: all 322 tests passed (43 files), including database owner/VA, protected-data, feature-switch, missing-activity, and read-audit checks; full ESLint and production build/TypeScript passed. Actual component preview checked load, transcript expansion, and available sections using fictional provider responses. Live Quo audio/API credentials still need verification before release.

## 2026-10-06 — Sign in with email + password (no more emailed links)

- Jordan: "Take out the login by code… Just do username and password now." Sign-in is Supabase email + password (`signInWithPassword`, auth-js 2.117, verified in the installed types). The magic-link form, `signInWithOtp`, is gone; `/auth/confirm` stays because password-reset links still land there.
- **Accounts.** Settings → Team "Add someone" creates the account with a starting password the owner picks (`auth.admin.createUser`, email pre-confirmed); no invite email. Each row has a "Set" box so the owner can reset a teammate's password. Both are written to `audit_log` (the password itself is never logged). Self-signup stays disabled in Supabase.
- **Own password.** `/account/password` (key icon beside Sign out; "Password" link in the sub portal). Also where "Forgot password?" emails land (`resetPasswordForEmail` → `/auth/confirm?next=/account/password`).
- **Rule.** `lib/auth/password.ts`: 10–72 characters, no leading/trailing space. Supabase's own minimum (6) is weaker; ours applies everywhere the CRM sets a password.
- **Errors.** Wrong email and wrong password give the same message, so the form doesn't reveal who has an account. Rate-limit responses get their own wording.
- **After a failed attempt the email stays filled in.** React 19 clears a form's fields when its action returns, so the action echoes the typed email back and the input uses it as its default. Found by the browser check; without it the second try silently sent an empty email.
- **Recovery email template** changed to `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=recovery&next=/account/password`, matching the form the old magic-link template used (the default `{{ .ConfirmationURL }}` form depends on a PKCE verifier cookie from the same browser).
- **First sign-in after this change.** Nobody has a password yet: use "Forgot password?" once, or the owner sets one under Settings → Team.
- **Not changed.** Owner TOTP two-factor (Phase 6a) is untouched; it still applies after the password step.

## 2026-10-06 — ESS logo in the app

- Jordan uploaded the logo (`public/ess-logo.png`, transparent PNG, 3786×1704: leaf mark over the boxed wordmark). It's used whole on the sign-in page and the subcontractor-portal header.
- `public/ess-mark.png` (512 px square) is the leaf + "ESS" cut from it, for the sidebar, phone header, "More" sheet, and the browser-tab icon (`app/icon.png`). `app/apple-icon.png` is the same on white, because iOS ignores transparency on home-screen icons. The old placeholder `app/favicon.ico` is gone.
- The crop is reproducible: `.smoke/make-mark.mjs` finds the gap in the frame's top line and takes the ink above the wordmark (ignoring stray pixels). Re-run it if the logo file changes.
- Images go through `next/image`, so the 100 KB original is served resized.

## 2026-10-06 — AIRnyc over Microsoft Graph (SPEC §7.4 mode 4)

- Jordan: "lets do microsoft graph". Verified against the Graph v1.0 docs the same day; differences from the spec's sketch:
  - **The Excel workbook API is delegated-only** ("Application: Not supported"), so the tracker is downloaded (`GET /drives/{d}/items/{i}/content` → 302 to a pre-authenticated URL, fetched without the bearer token) and read locally with `exceljs`. The CRM never writes to the tracker.
  - **`/shares/{url}` returns 403 under `Sites.Selected`**, so SharePoint addresses are resolved by path (`/sites/{host}:/{site-path}` → `/sites/{id}/drives` → `/drives/{id}/root:/{path}`). Sharing links are rejected with a message telling the user to copy the browser-bar address instead.
  - Simple upload (`PUT …:/{name}:/content`) now allows up to 250 MB, so no upload sessions.
- **Access model:** app-only (client credentials) with the `Sites.Selected` application permission and a **write** role granted on the one site by AIRnyc's admin (`POST /sites/{id}/permissions`). The app cannot see other sites; AIRnyc can revoke it at any time. The request text for AIRnyc IT is in RUNBOOK.
- **Sync** (worker, every 15 min, and "Sync now"): rows are matched by case ID; new rows become cases, tracker-owned fields (row, AIRnyc status, case manager, approved services, QC reviewer, NYCHA) are overwritten each run; member details only fill blanks (the VA may have corrected them); stage, consents, job link and QC status are the CRM's own. Rows with no case ID are skipped and counted. Member fields still go through `encryptMember`, so this works whichever way the parked AIRnyc-data change goes.
- **Folders:** the case folder is whichever folder under the configured root has the case ID in its name. "Send to AIRnyc" creates `{CASE_ID}_{LastName}_{Address}` when none exists. Uploads are button-only (rule 6) and audit-logged.
- **Settings:** `airnyc_mode` gains GRAPH (EMAIL dropped from the dropdown: never built); new settings columns for the tracker/root addresses, sheet, column mapping (jsonb) and the last sync outcome; new case columns for the folder's drive/item IDs, tracker status and sync time (migration 0034). The parked `wip/airnyc-unseal` branch also uses 0034/0035 and will need renumbering if revived.

## 2026-10-07 — Email and Quo controlled from the CRM

- Jordan: "control both my email and my Quo account directly through the CRM… send emails, reply, delete etc.; on Quo send out texts, and phone calls if you can."
- **Messages page is now the mail client.** Boxes: *To file* (unfiled, as before), *Inbox*, *Sent*, *Archived*, *Drafts & approvals*. Each open message has Reply (or *Text back*), Forward (email only), Archive, Delete, and *Call* for a phone number. *New message* at the top composes to any address or number.
- **Sending stays rule 6.** Reply/forward/new go through the same `composeMessage` action as before: "Send now" is the person's approval, "Save draft" goes to the Outbox. Email gains **Cc** and **attachments from the job's documents** (`outbound_messages.cc`, `.attachments`, migration 0035). A pricing document can only be attached when "Includes pricing" is ticked, on top of RLS hiding it from VAs. Replies carry `In-Reply-To`/`References`, so they thread in the recipient's mail app.
- **Archive/Delete mirror into Titan, but from the worker.** IMAP is blocked from Vercel, so the web app only marks the row (`archived_at`, `raw.trashed`, `raw.mailboxPending`); the worker's IMAP listener runs `runMailboxOps` after each new-mail check, moves the message to `\Archive` (created if the mailbox has none), `\Trash` or INBOX, and writes `raw.mailbox` with the folder or the error. Titan ignores `SEARCH HEADER Message-ID`, so the message is found by envelope listing within ±36 h of its date, same as the backfill. Seeded or local rows (no Message-ID) only change in the CRM.
- **Texts read as a conversation:** an open text shows everything exchanged with that number (both directions, which line sent it), with the selected one highlighted.
- **Calls: Quo's API has no endpoint to start a call** (verified against the Quo API reference 2026-10-06; calls are only placed from the Quo app). *Call* is a `tel:` link, which opens Quo (or the phone's dialer) with the number filled in. The call still lands on the timeline through the existing `call.completed` webhook.
- Delete does not purge: the message goes to Titan's Trash and the CRM row stays (hidden from every box) so the timeline keeps its history.

## 2026-10-07 — Titan calendar edited from the CRM

- Jordan: "full control of our calendar as well." Until now the schedule only showed Titan events; the CRM wrote nothing but job visits.
- **Everything happens in Titan, live, over CalDAV** (`lib/calendar/edit.ts`, `TitanCalendar.getObject/putObject/deleteObject`). New events are a PUT of `<uid>.ics` with `If-None-Match: *`; changes are GET → rewrite with ical.js → PUT with `If-Match` on the ETag, so an edit made in Titan in the meantime is never overwritten (the CRM says "changed in Titan since the schedule loaded, reload"). The schedule reads Titan again after every change; nothing is cached in the CRM.
- **Repeating events the iCalendar way:** "only this one" writes an exception VEVENT with `RECURRENCE-ID`; "the whole series" edits the master (text as given; a time change shifts every occurrence by the same amount, and existing exceptions keep their own times); deleting one occurrence adds `EXDATE`; deleting the series deletes the object. ical.js does not write `TZID` itself, so zoned times (from the master's `DTSTART`) get the parameter set explicitly, matching how Titan stores them.
- **Times are written in UTC** for new and single events (Titan displays them in the calendar's zone); all-day events as `VALUE=DATE` with an exclusive end, like every calendar app.
- **Schedule UI:** *New event* button and double-click on an empty slot; click a Titan event to change title, when, where, notes, or delete it; drag a Titan event to move it (one occurrence for a repeating one). Any calendar in the mailbox can be written to; which one is chosen per event.
- **No invitations:** nothing ever gets `ATTENDEE`/`ORGANIZER`, so Titan never emails anyone (rule 6). Every create/change/delete is audit-logged (`titan_event`).
- Tested live against Jordan's mailbox from the local app (create → edit → delete of a test event, cleaned up).

## 2026-10-07 — Visual refresh: "make it feel like an application"

- Jordan: the software "looks like mid-2000s software". The fix is a design system pass, not page-by-page rewrites, so every screen moves together:
  - **Canvas and surfaces.** The page is a faint green-grey; cards, panes and the sidebar's active item are white and lifted (`shadow-card`, hairline ring) instead of flat boxes with 1 px grey borders. Radius 12 px. A `.panel` class gives hand-built containers (Messages, Schedule, lists) the same look as `Card`.
  - **Type.** Inter (with its `cv11`/`ss01` alternates) replaces Geist; page titles are larger; table headers are small caps.
  - **Controls.** Inputs and buttons are 36 px high with a white fill and a soft shadow; the primary button has a slight inner highlight; filter chips (`.chip`/`.chip-on`) are pills.
  - **Schedule.** Day headers show the weekday and a large date (today in a green disc), a red "now" line, lighter gridlines, Titan events as tinted blocks with a colour bar rather than dashed outlines, and the long explanation folded behind "How the calendar works".
  - **Messages.** The list sits on a muted pane with the open message white; the action bar is a muted strip.
- Nothing functional changed; this is CSS and class names. Dark-mode tokens were kept in step.

## 2026-11-27 — Team inbox, My inbox and internal chat

- **Not in SPEC; requested and approved (Jordan) on 2026-11-27.** Rebuilt on `main` after #35 (tags/automations) was undone in #37, so it no longer depends on tags. Migrations are `0036_team_inbox` / `0037_team_inbox_rls`. **Merge only after the `PRODUCTION_DATABASE_URL` GitHub secret is set**, or the Messages page will query tables that don't exist yet (what broke Jobs after #35).
- **Views in Messages** (every box): **Team inbox** = all messages; **My inbox** = messages whose owner is me; **Unassigned** = messages with no owner. A message's owner, in order: (1) the person its conversation is assigned to; (2) the person who sent it, from the CRM (`outbound_messages.approved_by`, matched on `external_id`) or from their own mailbox (`from_address` = their login email); (3) the person it was emailed to (login email in To/Cc, case-insensitive, from `raw.email`, falling back to `to_address`); (4) for texts, the person who last texted that number from the CRM, so replies to my texts are mine. In the Inbox box, **My inbox shows received and sent together** as a personal history. The user's rule as of 2026-11-27 ("emails I received, emails I sent, my texts"), plus assignments; it replaced "sent to me + assigned" and, before that, "assigned + my jobs". Each listed message shows whose it is.
- **Team inbox** (in the Inbox box) shows everyone's received **and** sent messages combined, so it is the sum of every member's My inbox plus Unassigned; Unassigned stays incoming-only.
- **Client panel** beside the open message (a third column on wide screens, under the message otherwise): the lead/client's first name, last name, email(s), phone(s), open tasks (on the contact or their jobs), notes (incl. internal notes), appointments (their jobs' scheduled visits, upcoming first) and documents on their jobs. Loaded in the viewer's RLS transaction, so VAs never see priced documents there. Senders not in the CRM get an "Add as contact" button that pre-fills name/email/phone (`/contacts/new` now accepts those as query params). Not shown for AIRnyc members.
- **Conversations, not single messages, are assigned.** One conversation per person: the key is `c:<contact id>` when the message is linked to a contact, else `a:<other party's email/phone, lower-case>`, else `m:<message id>`. Later emails, texts and calls with that person follow the assignment automatically. (Replaced the first draft's per-thread key on 2026-11-27, when Messages became a conversation view.)
- **Internal notes** are `activities` rows (type NOTE, direction INTERNAL, `raw.conversationKey`). No code path sends an activity, so a note can't reach the client. They also appear on the job/contact timeline. Refused on AIRnyc/sealed messages (CLAUDE.md rule 5).
- **@mentions** match a member's full name, or first name when it's unique on the team; the author is never notified. Mentions in notes or chat, and being assigned a conversation by someone else, create `notifications`.
- **Team chat** (`/team-chat`, under Daily work): one room for OWNER + VA, refreshed every 20 s while open. The menu badge = new chat messages from others + unread mention/assignment notifications. Opening the page marks both read. You can delete your own messages; the owner can delete any.
- **RLS (0037):** staff only; notifications readable only by their recipient; chat posts only as yourself.
- **Messages opens as conversations** (requested from a reference screenshot of another CRM's conversation view, 2026-11-27). `/inbox` now has three panes:
  - **Left: one row per person**, newest first, over the last 180 days. Scope menu **Team inbox / My inbox / Unassigned**; tabs **Unread** (with count) / **All** / **Recent** (conversations you opened, latest first) / **Starred**; search; Select all + **Mark as read**; an unread badge and a star on each row.
  - **Middle: emails, texts and calls with that person, plus internal comments**, in one chat with day pills. Calls show duration, summary and transcript; emails show subject, the reply text without the quoted history, and a link to the full email; sealed AIRnyc items stay sealed.
  - **Right: the client panel** (first name, last name, email, phone, tasks, notes, appointments, documents).
  - **Message bar** with a channel menu **SMS / Email / Internal comment**. SMS and Email use the existing compose path with "Send now", so the person who clicks Send is the approver (the same as Send now in the compose form). Nothing is sent by the system on its own. Templates, attachments and drafts stay in the full compose form / Drafts & approvals. An internal comment is a NOTE that never leaves the team. The bar is hidden for AIRnyc conversations and do-not-contact people.
- **Unread** = incoming messages after the time *you* last opened that conversation; a conversation you never opened counts its last 7 days only, so the first visit isn't thousands of unread items. Reads and stars are personal (`conversation_reads`, `conversation_stars`, RLS: own rows only).
- The classic per-message boxes are kept as tabs: **To file** (`/inbox?box=review`, the SPEC §9.1 review queue; the Today dashboard now links here), Inbox, Sent, Archived.

## 2026-11-27 — Contact page as a 3-column workspace

- Requested from a reference screenshot of another CRM's contact view: **details on the left, conversations in the middle, notes/tasks/etc. on the right**. Built only from data the database already has, so it ships without a migration. Owner, Followers and Tags from the reference need new columns and wait until the `PRODUCTION_DATABASE_URL` secret is set (tags come back with the #35 work).
- **Left:** avatar, name, title · company, email/phone, then tabs **All fields** (the existing edit form), **DND** (one-click do-not-contact switch, `setDoNotContact`) and **Actions** (new job, add task/note, archive).
- **Middle:** emails, texts and calls with the person grouped by day (New York), oldest at the top and opened scrolled to the newest. Each item expands to the full text, with links to the job and to Messages; sealed AIRnyc items stay sealed. A one-line "Type a message…" bar opens the existing compose form, or explains why not when DND is on.
- **Right:** an icon rail switches between **Notes** (add, search; includes notes on their jobs), **Tasks** (add, tick done), **Appointments** (their scheduled jobs, upcoming/past), **Documents** (on their jobs; RLS hides priced ones from VAs) and **Jobs & properties**. Tab/panel choices are in the URL (`?tab=`, `?panel=`, `?q=`).
- Data: `lib/contacts/workspace.ts` (viewer's RLS transaction); view: `app/(app)/contacts/[id]/workspace-view.tsx`. Tests: `tests/db/contact-workspace.test.ts`.

## 2026-11-30 — Messages: Unread / Read / Starred on the current layout

- Requested so the live Messages page gets unread/starred filters **without waiting for the `PRODUCTION_DATABASE_URL` secret**, so **no migration**: the marks live in `activities.raw` (`raw.readBy` / `raw.starredBy`, `{ "<user id>": "<timestamp>" }`). The full conversation view with its own read/star tables is still in #36; when that ships it can take these marks over.
- **Personal:** each person has their own read status and stars. **Unread** = an incoming email/text from the last 14 days that *you* haven't opened; older mail and anything sent counts as read, so the first visit isn't hundreds of unread items.
- **Read** happens when you click a message open (not for the one shown by default). "Mark unread" on the open message, "Mark all as read" for the list, a star on the open message; chips **All / Unread (count) / Read / Starred** above the list in every box (To file, Inbox, Sent, Archived).
- Writes are single SQL statements that only touch those two keys. Code that rewrites `raw` (archive, worker mailbox moves, email backfill) spreads the existing object, so the marks survive; a worker write landing in the same instant as a click could drop that one mark, which is harmless.
- Tests: `tests/db/inbox-flags.test.ts` (runs as a VA, so RLS allows it).
- **Internal notes and tasks under each open message** (same day, same no-migration rule). A note is a NOTE activity (direction INTERNAL, `triage_status` SKIPPED so it never lands in To file) with `raw.aboutActivityId` and the message's contact/job, so it also shows on their timelines; the message shows its own notes plus the contact's/job's latest. Refused on AIRnyc/sealed messages. A task is a normal `tasks` row (contact/job/property/AIRnyc case from the message) whose description links back to the message (`/inbox?box=inbox&id=…`); that link is how a task from someone not yet in the CRM is found again. Tasks are assigned to you by default (pick anyone on the office team), have an optional due date, and can be ticked done right there; they also appear on the Tasks page. Tests: `tests/db/inbox-side.test.ts`.
- **@tagging in notes + minimize.** Typing `@Jordan` (first name when unique on the office team, else the full name) or clicking a "Tag: @Name" button tags that person; the tag is stored on the note (`raw.mentions`, office staff only, never the author). The message then shows an amber **@** in their list and under a new **@ Mentions** filter (count = tags they haven't seen); opening the message marks those notes seen (`raw.readBy` on the note), and it stays under @ Mentions afterwards. The notes & tasks area is **minimized by default** (a bar with the counts) so it doesn't take space when nobody needs it; it opens by itself when you were tagged on that message. No migration. Tests: `tests/db/inbox-mentions.test.ts`.

## 2026-11-30 — Messages: one conversation per contact / company, and a "Not in CRM" tab

- Requested so that, for example, every email from Vercel is one conversation instead of many rows. Still **no migration**: the conversation is computed per message (`lib/inbox/conversations.ts`, SQL and TypeScript versions kept identical by a test):
  - linked to a CRM contact → one conversation for that person (emails and texts);
  - texts/calls with a number not in the CRM → one per number;
  - email with a company not in the CRM → **one per domain**, sub-domains folded (`notifications@vercel.com`, `no-reply@mail.vercel.com` → `vercel.com`);
  - personal mail providers (gmail, yahoo, outlook, icloud…) and our own `ess-nyc.com` → one per address, so unrelated people are never merged.
- **Inbox, Sent and Archived** list one row per conversation (newest message first, with the number of messages and of unread ones); **To file** stays one row per message because each is filed separately. The open message shows the whole conversation (sent and received, newest first) as a list to jump between messages. Opening a conversation marks all of it read for you.
- **Not in CRM** filter (after Starred): messages with no linked contact, for easy follow-up / adding them as contacts.
- Grouping looks at the newest 3,000 matching messages, then shows the newest 100 conversations.
- **To file, grouped by sender too.** To file now also lists one row per conversation (the newest waiting message), so a pile of mail from one company is one row. Filing has a ticked-by-default **"Also file the other N waiting from {sender} the same way"**, and a one-click row **"Not client work? File all N from {sender} as Vendor / Spam / Other"** (`lib/inbox/file.ts`). Bulk filing only touches messages still waiting in To file, never ones already filed, and **never AIRnyc messages** (BLOCKED, sealed or on a case), which are always filed one by one. Filing stays a person's decision; nothing is filed automatically. Tests: `tests/db/inbox-file.test.ts`.
- Known flaky test (not from this work): `tests/db/airnyc.test.ts` "stores member fields only as ciphertext" checks the encrypted text doesn't contain "Ana", which random base64 occasionally does. Passes on re-run; worth hardening separately.
- **Speed fix (same day).** After #39–#41 went live, clicking a filter on Messages seemed to do nothing: the page took minutes to build. Cause: the "@tagged on this message?" check was written as a per-message sub-search of all notes; under row-level security Postgres ran it once per message (measured: over 5 minutes for a count on 40,000 messages). Now the person's tags are loaded once (`loadTagged`: one small query over notes) and messages are filtered by that id list (8 ms). The "whole conversation" lookup and bulk filing also pre-filter on plain columns (`conversationWhere`) before applying the exact grouping rule. A whole Messages page now builds in ~3–4 s on a 40,000-message test mailbox; the rest is mostly full-table scans that an index would fix, which needs a migration (after the `PRODUCTION_DATABASE_URL` secret).

## 2026-11-30 — Contacts import / export (CSV)

- Requested by Andrea. No migration. **People → Export** downloads every active contact as a CSV (opens in Excel / Google Sheets; same columns as the template, so an export re-imports cleanly). **People → Import** takes a CSV (template downloadable from the page), shows a **preview** (New / Already in CRM / Problem, with the reason per row), and only then saves the new rows.
- Columns are matched by header name, so our template and exports from Google Contacts, Outlook, GoHighLevel or a hand-made sheet work (First/Last/Full Name, Company/Organization/Business Name, Title, any "email" / "phone" / "mobile" column, Preferred Channel, Do Not Contact, Notes). Unknown columns are listed as "not imported".
- **Duplicates are skipped**: a row whose email or phone already belongs to a contact (or to an earlier row of the same file). Phones are normalized to E.164 first. Importing the same file twice adds nothing. Bad emails/phones and empty rows are listed as problems and skipped.
- A company that isn't in the CRM is created as an organization (matched by name, case-insensitive). Contacts are saved with source MANUAL (there is no IMPORT source value; adding one needs a migration).
- Office staff (owner + VAs) can export and import, the same people who can already see and add contacts; RLS applies. Up to 2,000 rows / 2 MB per file. Tests: `tests/db/contacts-import.test.ts`.

## 2026-12-01 — Invoices page (owner only, no amounts)

- Requested by Andrea. **Owner tools → Invoices** (`/invoices`) lists every invoice the CRM has from FreshBooks (`invoices_cache`, kept current by the FreshBooks webhooks and the invoice-history job): invoice #, client (linked), job # and address (linked to the job's Proposal & billing tab), FreshBooks status, issued and due dates, **Paid / Partly paid / Not paid**, and how many days late. Tabs: Not paid yet (default), Overdue, Drafts, Paid, All; search by invoice #, job #, client or address. Count tiles: not paid, overdue, drafts, paid in the last 30 days.
- **No dollar amounts** on the page (asked for explicitly: "just a reference … who hasn't paid … do not include the number"). The loader doesn't return them at all; amounts stay in FreshBooks and on the job's Proposal & billing tab.
- Read-only: invoices are still created on Delivered and sent from FreshBooks. Owner only, by page guard and by RLS on `invoices_cache` (VAs get an empty list; tested). Letting VAs see this page would need Jordan's OK and an RLS change (migration), since pricing/financial tables are owner-only (CLAUDE.md rule 4).
- No migration. Tests: `tests/db/invoice-list.test.ts`.

## 2026-12-01 — Team board (Monday-style to-do list)

- Requested by Andrea ("a workspace like in monday.com where we can ask a to do list"). **Workspaces → Team board** (`/board`). No migration: board items are ordinary `tasks`, so they also show on Tasks, Today and job/contact pages, and system tasks (violations, call next steps, renewals) appear on the board too.
- Groups: **by Status** (To do / Working on it / Done), **by Person** (one group per office team member + Not assigned), or **by Due date** (Overdue / Today / This week / Later / No due date). Finished items (Done / Not needed) sit in a collapsed last group for 14 days. **Everyone / Mine** filter.
- Each row is edited in place and saves on change: item name, person, status pill, due date. Rows link to their job and contact. **"Add item"** at the bottom of a group creates a task with that group's status / person / due date, so asking someone to do something is adding it in their group (or picking them in the Person column). New items default to the person adding them.
- Statuses map to the existing task statuses (OPEN → To do, IN_PROGRESS → Working on it, DONE, CANCELED → Not needed). Custom groups, priority and extra columns like Monday's need new columns, so they wait for the `PRODUCTION_DATABASE_URL` secret. Tests: `tests/db/team-board.test.ts`.

## 2026-12-02 — #36 brought up to date: chat-style Messages + everything since, and a speed migration

- Andrea chose the chat-style layout ("like this", with the #36 screenshot) as the main Messages page. #36 was merged with `main` (#39–#45) and with #42 (speed fix), and now:
  - **Conversations use the live grouping rule** (`lib/inbox/conversations.ts`): one per CRM contact, per phone number, per company domain (`vercel.com`, sub-domains folded), or per personal address (gmail etc. and ess-nyc.com). `lib/team/inbox` re-uses it, so assignments, notes and links all use the same keys. Company conversations are named by their domain.
  - **Tabs:** Unread / All / Recent / Starred plus **Not in CRM** and **@ Mentions** (conversations with a note that tags you, until you open them).
  - **Internal comments** written in the conversation are the same kind of note as **Notes & tasks** under a message (`raw.aboutActivityId` + `raw.mentions`), so they show in both places and count for @ Mentions; the thread shows notes on the conversation and on any of its messages.
  - **Opening a conversation** marks it read in the conversation view, marks its messages read in the classic boxes, and clears your @tags in it.
  - **Add a task** in the client panel (linked to the person/job and the conversation's last message).
  - The classic boxes (**To file** grouped by sender with file-all, Inbox, Sent, Archived) are unchanged from `main`; links keep `box=` so they never fall into the conversation view.
- **Speed.** Measured on a 40,000-message test mailbox:
  - **Migration 0038 `rls_initplan`** rewrites every public RLS policy so `is_staff()` / `is_owner()` / `current_app_role()` / `auth.uid()` are wrapped in `(select …)` and run once per query instead of once per row (Supabase's documented fix). Same conditions, so the same access; `tests/db/rls-initplan.test.ts` checks no bare call is left and that VA / owner / sub access still behaves. Opening a conversation: 2.9 s → 0.04 s; it speeds up every list in the CRM.
  - The conversation list groups on cheap columns first and works out "whose conversation" only from its assignment and its **3 newest messages** (was: every message). 3.7 s → 0.4 s. So My inbox counts a conversation as yours when it's assigned to you or one of its 3 latest messages is yours.

## 2026-12-02 — Boards (Monday-style workspace)

- Requested by Andrea ("build a workspace just like monday.com"), from their Monday sidebar (Jordan's To Do List, Lead Inspection Reports, Team to-do list, Gas Pro Inspection Clients, HPD Exemption Tracker). **Workspaces → Boards** (`/boards`): a board list on the left with **+**, the open board on the right.
- **New tables** (0039 `boards`, 0040 `boards_rls`): `boards` (name, description, owner_only), `board_groups` (name, color, position), `board_columns` (name, type, settings: status labels), `board_items` (name, group, position), `board_item_values` (one cell per item × column, JSON). Column types: **Text, Status** (colored labels; "+ New label…" adds one), **Person** (office team), **Date** (past dates red), **Number, Checkbox, Link**.
- **Templates** when creating: Blank, To-do list, Inspection reports, Client tracker, Applications tracker (e.g. HPD exemptions). Everything is editable afterwards: rename the board, groups, columns and items in place; add/delete groups and columns; move items between groups; search the board. Changes save as you go.
- **Access:** office staff only. A board can be **owner only** (only the owner can set it): it and all its groups, columns, items and cells are hidden from VAs in RLS (`can_see_board()`), so anything sensitive typed into a board (prices) stays with Jordan (CLAUDE.md rule 4). Items are archived rather than deleted (hard delete is owner only); deleting a group or column removes its contents. RLS helpers are wrapped in `(select …)` as in 0038.
- Boards are separate from **Team board** (which shows the CRM's tasks). Importing items from Monday isn't built; the Monday connector could read the boards later if Jordan wants that. Tests: `tests/db/boards.test.ts` (column types, template, cells/labels/groups/columns, owner-only invisibility to VAs and non-staff).
## 2026-12-02 — Today page: "Today" agenda instead of "Today's route"

- Requested by Andrea: the dashboard's route card becomes a list of today's tasks and calendar events. **Today** card = one list in time order (`lib/dashboard/agenda.ts`): all-day Titan events first, then **Visits** (jobs scheduled today), **Events** (Titan calendar events today, read live with the Calendar page's hidden-calendar setting; a Titan outage only hides them with a note) and **Tasks** (my open tasks due today, with a Done button). "Open calendar" goes to today's day view; when there are 2+ visits a "Plan today's route" link keeps the route page one click away. Tests: `tests/agenda.test.ts`.
- **Board progress, checkboxes and bulk changes** (2026-12-02, from Andrea's Monday screenshots). Each group ends with a **Summary** row: under every Status column, one bar split by label and sized by how many items have each label (empty in grey; hover for label, % and count). The **board list** shows the same kind of bar for each board, from its first Status column (archived items left out). Rows have **checkboxes** with select-all per group; a bar appears with **Set {Status}…**, **Move to…**, **Delete** and **Clear** for the selected items. Status cells fill the whole cell like Monday. No migration.

## Boards: fill a whole row when adding an item; group colors (2026-12-02)

The "Add item" line at the bottom of each group is now a full table row: Status, Date, Person, Notes etc.
can be set before pressing Enter/Add, and the item plus those cells are saved in one transaction
(`addItemAction(boardId, groupId, name, cells)`). Each group's colored bar can be changed from the
dot next to its name (`recolorGroupAction`, same 8-color palette as status labels).

## Boards: subitems and "Import from Monday" (2026-12-02)

- `board_items.parent_item_id` (0041) makes an item a **subitem** of another item on the same board and group
  (one level only, like Monday's classic subitems). Subitems share the board's columns; moving or deleting an
  item takes its subitems with it. RLS is unchanged (rows still carry `board_id`).
- **/boards/import** takes an `ess-boards` JSON bundle (built from Monday's API with the Monday connector, so
  column types and label colors are exact) or a Monday Excel export (.xlsx; layout assumed: board name in A1,
  group title row, header row starting "Name", subitems under a "Subitems" header row with the name in
  column B; types guessed). The .xlsx layout was written from Monday's documented export, not yet checked
  against a real file.
- A board whose name is already listed is skipped (importing twice adds nothing). Owner-only boards in a bundle
  (Invoice Tracker: it has amounts) are imported by the OWNER only, per CLAUDE.md rule 4.
- Monday column types: status/dropdown → Status (dropdown labels get palette colors), people → Person when every
  name matches a team member (else Text, nothing lost), timeline/long text/email/phone → Text; file and
  subtasks columns are not copied (files stay in Monday).

## 2026-12-03 — Messages split into Email and Phone & texts; review fixes

Requested by Jordan ("I want everything to be separated: emails and phone system") after a review of the rebuilt app.

- **Two mailboxes.** Messages has an **Email | Phone & texts** switch (`?ch=phone`; email is the default). Every part of
  Messages works on one side at a time: Conversations, To file, Inbox, Sent, Archived and Drafts & approvals, plus
  their counts. Email = `EMAIL_IN` / `EMAIL_OUT`; phone = `SMS` + `CALL` (`lib/inbox/channel.ts`).
- **A person can have a conversation on each side.** The conversation key is unchanged (one per contact / company /
  number), so assignments, stars and internal comments still belong to the person. The list, snippet, thread and
  unread count are built only from that side's messages.
- **Read markers are per side.** Opening someone's emails no longer marks their texts read. `conversation_reads` keeps
  the key as `<key>#email` / `<key>#phone`; rows saved before the split have no suffix and count for both. No migration.
- **Replying** offers only that side's channel (Email, or Text) plus the internal comment. "New message" is
  "New email" / "New text".
- **Links without `ch`** (notifications, tasks, contact pages) open on the side of the message they point at; a
  conversation link opens on the side of its newest message.
- **Menu badge** on Messages = unread emails + unread texts/calls, the same two numbers the switch shows
  (`unreadByChannel`). It used to be "to file + drafts", which never matched the page. To file and drafts still show
  on their tabs and on Today.
- **Other fixes from the review:**
  - Calendar opens on Day view on phones (a week showed Mon–Wed only); the page is titled Calendar, not Schedule.
  - Boards stack each item as a card on phones instead of scrolling sideways. An empty Status reads "Set status"
    rather than a grey block; empty dates no longer show "mm/dd/yyyy"; label text is dark on light label colours.
  - "Team board" is now **Team to-dos**, so it isn't confused with Boards.
  - Wording: Settings points at Messages → Drafts & approvals / To file (not "Review queue"); stage changes in a job's
    history read "Lab Pending → Drafting" (display only, the log is unchanged); the job button says "Move to <stage>".
  - Contact page side icons have a word under each; opening a person highlights one menu item, not two; Today no
    longer shows stale jobs twice.
- Checked: typecheck, lint, 416 tests (one new: email and phone lists, threads, unread counts and read markers stay
  separate, and pre-split read markers still count), production build, and the changed screens in a browser at desktop
  and phone size against the local test database.

## 2026-12-03 — Unused features switched off (hidden, not deleted)

Jordan: "a lot of the features that we have wouldn't have been used", naming Daily route, Compliance, Campaigns,
AIRnyc cases, Government bids and the task list.

- **Switched off** in `lib/features.ts`: Daily route, Campaigns, Government bids, the "All tasks" page, and
  Compliance's menu entry. Off means the page leaves the menu, ⌘K search, "+ New" and Today, and its background jobs
  stop. The code, the data and the page's address stay; setting the flag back to `true` restores it.
- **Government bids** also stops its two worker jobs (City Record every 6 h, bid alert emails every 2 min), its rows on
  Today and its section in the daily digest. System health ignores the two stopped jobs instead of reporting them stalled.
- **Compliance reminders stay on.** Next-cycle scheduling (LL152, LL126…), licence / COI expiry alerts, and their rows
  on Today and in the digest are unchanged, and still link to the Compliance page. Only the menu entry is gone. Jordan
  hasn't said whether he wants these; they are repeat business, so they stay until he says otherwise.
- **Tasks stay.** Only the "All tasks" list is hidden; Team to-dos shows the same tasks.
- **AIRnyc stays** (ESS is taking referrals). The SharePoint connection is already built (2026-10-06, Graph mode) and
  waits on AIRnyc IT granting access; the request to send them is in `docs/RUNBOOK.md`.
- Nothing is deleted and there is no migration. Tests: `tests/unit/features.test.ts`.

## 2026-12-04 — Compliance reminders off; first pass at page speed

**Compliance reminders switched off** (Jordan: "Turn off the compliance reminders"). New flag
`FEATURES.complianceReminders = false` in `lib/features.ts`:
- Today no longer shows "licence / insurance expiring" or "compliance cycles due" rows, and the "Deadlines coming up"
  box is hidden (with bids off too it would always be empty).
- The daily digest and its text drop both sections.
- The worker's `compliance` job stops, so no more "next cycle" outreach tasks or expiry-alert tasks are created. System
  health skips that job. Tasks it already created stay until someone completes them.
- Nothing is deleted: next-cycle dates, credentials, sub insurance dates and the Compliance page (by address) are intact.
  Turning the flag back on resumes from where it stopped; closed jobs that built up in the meantime get their outreach
  tasks then (50 per run).

**Speed** (Jordan: "the software feels very laggy"). Measured locally by logging every statement Postgres received
per page view; production timings were not available (Vercel keeps no request durations we could read).
- The app runs in `pdx1`, next to the database, so region mismatch is not the cause.
- **Every page made ~8 avoidable database round trips.** Each statement is one network trip and they run one after
  another. Fixed: `runAsUser` sets the claims and the role in one statement instead of two (saves one per
  transaction, three per page), and the menu's badge counts are one statement instead of five (`lib/nav-counts.ts`).
  Measured before → after: Today 40 → 32, job page 41 → 33, Messages 29 → 20, Clients 21 → 13, Jobs 22 → 14.
- **Today waited for Titan's calendar on every visit** (a live CalDAV lookup, up to an 8 s timeout) before sending
  anything. It now sends the page straight away with visits and tasks, and adds calendar events when Titan answers
  (`<Suspense>`). The Calendar page asks Titan and the database at the same time instead of one after the other.
- Not done yet, in order of likely benefit: (1) the sign-in profile lookup is its own transaction on every page (4
  trips); (2) Today and the job page still make 30+ sequential trips; (3) no page caches anything, so going back to a
  page redoes all of it; (4) users are in New York and the servers in Oregon (~70 ms per request), which only moving
  both the app and the database east would change.
- Tests: `tests/db/nav-counts.test.ts`; the RLS suite covers the one-statement role switch.

## 2026-12-04 — Messages redesign

Jordan asked for Messages to look and feel more like finished software. Looks only; nothing about what
is sent, to whom, or who can see what has changed.

- One shared header for every Messages screen (`components/inbox/messages-header.tsx`): a green band
  with the counts that matter (Unread, Needs reply, Unassigned, To file) and the New button, then one
  row with the Email | Phone & texts switch and the folders. Conversations, the filing boxes and
  Drafts & approvals all use it.
- New "Needs reply" filter (`waiting` in `CONV_TABS`): conversations whose last message came from the
  other person. It is worked out from the list already loaded, so it costs no extra database trip.
- Conversation list: filters are labelled pills instead of six icon columns; unread rows are tinted.
- Thread: texts are chat bubbles (ours in green), emails are cards with the subject on top, calls are
  cards that say Incoming / Outgoing / Missed. The assignment picker sits on its own line under the
  name so the name is never squeezed.
- Reply box: Text / Email / Internal comment are visible tabs instead of a hidden dropdown.
- On a phone, an open conversation hides the header so the thread gets the whole screen.
- Artwork is inline SVG (`components/inbox/art.tsx`), no image files or outside requests. The sound-wave
  strip on call cards is decoration, not the real audio.

## 2026-12-04 — Today redesign

Looks only; the same numbers, lists and links as before. (A first version with a green header band
like Messages was dropped the same day: Jordan wanted something more modern.)

- A grid of rounded cards. One dark summary card carries the greeting, a one-line summary
  ("2 visits today, and 7 things need you"), the New job / New property buttons and a ring showing how
  many things are waiting, split by box (amber for a box with something late).
- "Needs you" is one card of slim rows (`DashboardBox variant="row"`); each still opens its full list.
- The four totals are their own cards, moved up from the bottom of the page.
- Today's schedule is a timeline; an empty day shows a small illustration.
- "Jobs by stage" is a column per stage on wide screens and one slim bar per stage on narrower ones.

## 2026-11-25 — Automation part 1: tags

- **Not in SPEC.** Requested on 2026-11-25 (with Jordan's approval) as the first of three parts of a HubSpot/GoHighLevel-style automation system: (1) tags, (2) a workflow engine with triggers, conditions and steps, (3) the remaining triggers. Each part ships as its own PR.
- **One shared tag list** (`tags`: name, colour, description) usable on people, companies and jobs, through three link tables (`contact_tags`, `organization_tags`, `job_tags`) rather than one polymorphic table, so each link has a real foreign key and deleting a record or tag cascades. Names are unique ignoring case (`lower(name)` index); typing an existing name in any case reuses that tag.
- **Who can do what (RLS, migration 0043).** Tags are working labels, not money or member data, so OWNER + VA can see, create, rename, add and remove them, like the other core CRM tables. Deleting a tag (which takes it off every record) is OWNER only. FIELD, SUB and no-role users see no tags. Tested in `tests/db/tags.test.ts`.
- **Link rows keep `created_at` / `created_by`.** Part 2's "tag added" trigger reads new link rows; removing a tag deletes the row, so there's no history of removals yet (part 2 adds an event if a "tag removed" trigger needs one).
- **UI.** A tag editor under the header on person, company and job pages (suggests existing tags as you type; a new name creates the tag). People, Companies and the Jobs list get an "Any tag" filter and show each row's tags. Settings → Tags lists every tag with how many people/companies/jobs use it (each count links to the filtered list), and lets staff rename/recolour and the owner delete.
- **Known flaky test, unrelated:** `tests/db/calendar.test.ts` asserts the calendar text doesn't contain "650" (the test job's price), but the text includes the job's random UUID, so roughly 1 run in 140 fails when the UUID contains "650". Left as is in this PR; worth tightening to "$650"/"650.00" separately.

## 2026-12-03 — Organizing contacts: tags back, contact type, People filters

- **Tags restored.** The tags work from PR #35 had been reverted; it comes back unchanged in behaviour, as
  migrations 0042 (tables) and 0043 (RLS, with helpers wrapped in `(select …)` per 0038), since 0036/0037 are
  now other migrations.
- **Contact type** (Client, Lead, Past client, Partner, Vendor / sub, Other) is new: `contacts.relationship`,
  null = automatic. The automatic type is worked out in SQL (`lib/contacts/kind.ts`), first match wins: company
  is a sub/lab → Vendor; referral partner/agency → Partner; won job (signed or later) active in the last 12
  months → Client; older won job → Past client; open lead/proposal or came in by web form, call, email, mailer
  or referral → Lead; else Other. Staff can fix it by hand on the contact page; picking "Automatic" clears it.
  Computed on read, so it never goes stale (no nightly job).
- **People page:** type tabs with counts, plus filters for tag, company type, brand, source, "no contact in
  30/90/180 days", "has an open job", "do not contact", and sort. Filters live in the URL so a filtered list can
  be bookmarked or shared. Saved lists, owners/followers and a duplicate finder are later steps.
- Tested in `tests/db/contact-kind.test.ts` and `tests/db/tags.test.ts`.

## 2026-12-07 — Boards: drag to reorder the board list

- Requested by Andrea (to put Jordan's to-do list at the top). Drag a board by the grip that appears on hover
  (always shown on touch screens); the keyboard works too (focus the grip, then up/down arrows).
- **One order for the whole team**, kept in the existing `boards.position` column, so no migration. Staff can
  reorder (same as renaming a board). A VA's list doesn't include owner-only boards, so their reorder only
  swaps positions among the boards they can see; owner-only boards keep their slots. A list that doesn't match
  what the viewer can see (stale page) is refused with "reload and try again". Tested in
  `tests/db/boards-reorder.test.ts`.

## 2026-12-07 — Tags in Messages

Messages reuses the person (contact) tags instead of adding separate conversation tags, so a tag set
in Messages shows on the contact page and vice versa. The client panel beside a conversation gets the
same tag editor as the contact page; conversation rows show the person's tags; a "Tag" picker filters
the list (`?tag=`) to people carrying that tag. AIRnyc-protected conversations show no tags and no
editor, matching the panel, which is already hidden for them. Tag changes now also revalidate `/inbox`.

## 2026-12-07 — Angi leads from email

Angi sends a "Job Request from an Angi customer" email per opportunity. The IMAP ingest now recognizes
those (sender on angi.com / angieslist.com / homeadvisor.com and a job-request subject; invoices and
other Angi mail are ignored) and `lib/mail/angi.ts` turns each into a Lead-stage job with source
`ANGI` (new `contact_source` value, migration 0044), the person as a contact when the email names
them (matched by email/phone first), the tags "New lead" and "Angi" on job and person, and a task due
in an hour to respond on Angi before the request expires. Angi's id for the opportunity (`sroid` in
the link) is kept in the job notes, so the "expires soon" reminder or the details email after
accepting updates the same job. Angi's email layout isn't documented, so parsing reads labelled lines
when present and falls back to the link alone. Nothing is sent to the customer, and accepting the
lead (which can cost a fee) stays a person's decision in Angi. "New lead" rather than "Lead", so it
isn't confused with lead (paint) work.

## 2026-12-07 — Tags page (Workspaces → Tags)

A read-and-browse page for tags at `/tags`, in the sidebar under Workspaces: every tag as a card with
how many people, companies and jobs carry it, and, for the picked tag (`?tag=`), those records in one
place (100 per section, with a link to the full filtered list). Editing tags stays in Settings → Tags
("Manage tags"). Jobs show number, title/service, stage, client and address only — no prices.

## 2026-12-07 — Automations back (workflows: when → only if → then)

- Requested by Andrea ("create workflow where I can put automation"). This is automation parts 2 and 3
  from 2026-11-25 (PR #35), which were undone with the tags in #37 because the live database hadn't
  been migrated. Tags came back in #51; this brings back the workflow engine unchanged in behaviour.
  The production database workflow now migrates on merge, so the earlier breakage can't recur.
- Migrations are now `0045_workflows` (tables, no `auto_send` column — workflows never send) and
  `0046_workflows_rls` (staff read, OWNER writes; helpers wrapped in `(select …)` per 0038).
- **Automations** sits in the sidebar under Workspaces, next to Tags (it was under More tools).
- `lib/tags.ts` write helpers accept the worker's connection as well as a user transaction, since
  workflow steps add and remove tags from the worker.
- Triggers: job enters a stage, tag added (so "Angi" from Angi leads can start a workflow), new job,
  new person, message received, before a scheduled visit, invoice paid, compliance due. Steps: wait,
  email, text, task, add/remove tag, move stage, notify owner, stop if the client replied. Emails and
  texts are Outbox drafts for a person to approve; AIRnyc and do-not-contact are never messaged.

## 2026-12-07 — Property addresses under each person

- Requested by Andrea: show a person's property address under their name. The People list shows up to
  two addresses under each name (then "+N more"); the contact page shows up to three under the name, with
  the role (Owner, Tenant…), and the full list stays under Jobs & properties.
- A person's properties = the ones they're linked to on a property page (`property_roles`, active) plus
  job sites where they're the client, once each (`lib/contacts/properties.ts`). Job-only ones show as
  "Job site". Linking still happens on the property page (People & companies); no migration.

## 2026-12-07 — No more "New inbound — qualify" to-dos

SPEC §6.1 said an unknown caller/texter gets a Lead contact plus a "New inbound — qualify" task. Nobody
worked them (597 open and overdue), so at the team's request the CRM no longer creates the task, and
migration 0047 deletes the open ones. The Lead contact and the call/text in Messages are unchanged. If
the team wants the reminder back, they can build it as an Automation.

## 2026-12-07 — "Violation outreach" workspace

The nightly NYC Open Data check creates "New violations at … — draft outreach" to-dos. At the team's
request they now have their own page, Workspaces → Violation outreach (same table as Team to-dos, grouped
by due date by default, no "+ Add item"), and no longer appear on Team to-dos. Each row shows a
"Violation outreach" label and a link to the property. Matched on source SYSTEM_RULE + the title suffix
(lib/tasks/outreach.ts), so no schema change.

## 2026-12-07 — Team to-dos: person buttons, columns, notes

At the team's request: "By person" shows a button per staff member (Everyone / each person / Not
assigned); picking one shows only that person's to-dos, by due date. "By due date" is now side-by-side
columns, one per person, most urgent first (overdue on top, no date last). Every to-do has a Notes box
(stored in `tasks.description`, saved on blur). The Violation outreach workspace keeps the time-bucket
layout. There's no separate priority field yet; "urgency" is the due date.

## 2026-12-07 — Delete button on Team to-dos

Each to-do on Team to-dos / Violation outreach has a trash button (shown on hover on desktop, always on
phones) with an "Are you sure?" prompt. It archives the task (`archived_at`) instead of a hard delete:
RLS lets only an owner hard-delete, archiving works for all staff, and every task list already hides
archived tasks — and it stays recoverable.

## 2026-12-09 — Installable phone app (home-screen app, not an App Store app)

Jordan asked for a mobile app. The CRM is now installable from the browser ("Add to Home Screen"): its
own ESS icon, opens full screen without browser bars, same sign-in and same data rules as the website.

- `app/manifest.ts` (name, icons, standalone display, shortcuts to New job / Messages / Calendar),
  `public/app-icon-192.png` and `-512.png`, Apple home-screen settings in `app/layout.tsx`.
- `components/install-app.tsx`: a one-time card on phones. Android gets an Install button; iPhone has no
  such button, so it shows the two taps in Safari. Hidden once installed or dismissed.
- The phone top bar and bottom tabs leave room for the notch and the home bar.
- **No offline mode, on purpose.** Nothing from the CRM is stored on the phone (pricing and AIRnyc data
  stay on the server); with no signal the app shows the browser's offline page.
- Not done: push notifications, and App Store / Google Play listings (those need Apple and Google
  developer accounts and a store review; this app can be wrapped for them later without a rewrite).

## 2026-12-07 — Team to-dos: a person's own groups instead of date buckets

At the team's request, Team to-dos → By person → (a name) no longer splits into Overdue / Today / This
week / Later / No due date. It shows that person's main list ("To-dos", most urgent first), then any
groups added with "+ Add group" (like Boards: rename in place, delete with the trash — its to-dos go back
to the main list), then Done. New table `todo_groups` (owner = profile) and `tasks.todo_group_id`
(on delete set null); RLS: staff can manage any group (0050), same as the to-dos themselves.


## 2026-12-09 — Website contact form emails become leads

The ess-nyc.com site (built separately, not in a repo we can change) emails each contact-form submission
to sales@ess-nyc.com, sent FROM sales@ with the subject "New Contact Form Submission - <service>". The
IMAP ingest now treats those as inbound (not ESS-sent) and runs them through the same `acceptWebLead`
path as the /api/leads POST: person + property + Lead job (source WEB_FORM) + task + Outbox draft
(never auto-sent), tagged "New lead" and "Website contact". The email is filed under the person/job and
marked handled. A form email without a name or an email/phone stays in the inbox. Parsing is
label-based and forgiving (lib/mail/web-form.ts) since the site's email layout may change.

## 2026-12-09 — Team members' own Titan mailboxes, read directly (no forwarding)

Andrea asked for her and Jordan's own email in Messages → My inbox without setting up forwarding.
The worker now reads every mailbox listed as `TITAN_USER` + `TITAN_USER_2…_9` (passwords
`TITAN_PASSWORD_N`, Titan app passwords, worker only), each on its own IMAP connection, INBOX and the
Sent folder (`TITAN_READ_SENT`, default on). Each folder keeps its own UID cursor in
`mail_sync_state` and, as before, starts from "now" (no history import). Sent mail comes in as
outbound because the sender is an ess-nyc.com address; mail the CRM sent itself is skipped by the
existing Message-ID dedupe, and Sent-folder mail is never treated as a website form submission.
Only `TITAN_USER` sends. Archive/Delete act in the mailbox a message was imported from
(`channel_line`); the main mailbox handles everything else. Visibility is unchanged: everyone on the
team sees these emails in the Team inbox (Andrea confirmed "Whole team"), and My inbox picks them up by
the person's login address (lib/team/inbox.ts). The one-off HTML backfill stays on the main mailbox.
Spec §6.3 assumed forwarding into one CRM mailbox; Titan app passwords (2FA on) make direct reads safe.

## 2026-12-09 — Messages header matches Today

Jordan asked for Messages to match the Today page. The green header band is replaced by the same dark
summary card (title, description, New button) with the counts as white cards beside it. Looks only;
`components/inbox/messages-header.tsx`, used by conversations, the filing boxes and Drafts & approvals.

## 2026-12-09 — Push notifications (web push)

Jordan asked for push notifications. Staff can switch them on per device from the bell in the menu
(desktop browsers, Android, and iPhone once the CRM is on the home screen).

- **What notifies.** New inbound texts and missed calls; @mentions and "assigned to you"; emails only if
  that device asks for them (off by default: volume). A text/call/email goes to whoever the conversation
  is assigned to, or to the whole team when nobody is.
- **What a notification says.** Sender and the start of a text; sender and subject for an email. An
  AIRnyc / protected message says only "New protected message": no name, number, subject or text leaves
  the CRM (CLAUDE.md rule 5; tested in `tests/db/push.test.ts`). Nothing about pricing is ever pushed.
- **Never to clients.** Push goes to OWNER and VA devices only. Subcontractors cannot register a device
  (RLS, migration 0052); nobody can read anyone else's devices.
- **Not news, no push.** Anything older than 15 minutes is skipped, so a first mailbox sync or a history
  import doesn't flood phones. A re-delivered Quo webhook doesn't notify twice (`xmax = 0`).
- **Failure is quiet.** A failed push never breaks a webhook, a mail import or a save. A device the push
  service reports as gone is forgotten.
- **Off until configured.** Needs three VAPID settings on both Vercel and the worker (RUNBOOK "Push
  notifications"). `public/sw.js` handles push only and caches nothing.
- Library: `web-push` 4 (named exports; a default import fails at build). Followed the Next.js PWA guide
  in `node_modules/next/dist/docs` rather than older examples.

## 2026-12-09 — Group texts are their own conversations

Jordan noticed Phone & texts didn't show group chats. They were arriving, but each text in a group was
filed under whoever sent it, as if it were one-to-one, so a group was scattered across people's threads.

- **Quo docs checked (API version 2026-03-30).** A text webhook's `context` carries `senderIdentifier`,
  `recipientIdentifiers` (array) and `conversationId`; there is no `participants` field on text events
  (calls have one). The docs do not say that `recipientIdentifiers` lists every group member, and do not
  describe how a reply to a group is routed. Sending accepts up to 10 numbers in `to`.
- **Rule.** A text is a group text when sender + recipients, minus every line of ours, is more than one
  number (`groupOf` in `lib/comms/quo-events.ts`). It is saved with `group_key` (the Quo conversation id)
  and `group_participants`. Conversation key `g:<id>` comes first, so a group is one conversation in
  Messages; a person's own thread leaves their group texts out. Nothing is called a group when we have
  no lines on file (we couldn't tell our number from a participant).
- **Past texts.** Migration 0054 marks group texts already saved, from the stored Quo event. AIRnyc-line
  texts keep no stored event, so old AIRnyc group texts stay where they were; new ones are grouped.
- **Replying.** Not from the CRM yet: the reply box on a group offers internal comments only and points
  to the Quo app. Sending one text to several clients is a client-communication decision for Jordan,
  and Quo doesn't document reply routing. To revisit once Jordan decides.
- The screen shows who sent each text, a Group badge in the list, and the people in the side panel
  (linked to their contact when they are in the CRM).

## 2026-12-10 — One-time import of past emails per mailbox

Ruvie's own mailbox started syncing "from now" and she asked for her past messages. `TITAN_HISTORY_DAYS`
/ `TITAN_HISTORY_DAYS_N` (capped at 730) turns on a one-time import of that many days of INBOX and
Sent, 50 messages per worker tick so new mail isn't held up. Progress is a separate
`mail_sync_state` row per folder (`history:<folder>`), so no migration was needed. Only UIDs at or
below the live cursor are imported (the live loop owns newer ones) and the existing Message-ID dedupe
skips anything already in the CRM. Old mail goes in with `historical: true`: triage SKIPPED and no Angi
or website-form lead, EMSL result or other automation, because that mail was already acted on when it
arrived. Contact/job/property linking is the same as for new mail.

## 2026-12-10 — "Needs reply" can be set by hand

Messages → Needs reply stays automatic (the client wrote last; Andrea chose to keep it for all
conversations) and each conversation now has a **Needs reply** / **No reply needed** button.
The choice is team-wide (table `conversation_reply_state`, staff-only RLS, like assignments) and
only counts while it is newer than the conversation's last message: a new message from the client
brings a dismissed conversation back, and ESS replying clears a hand-set "Needs reply", so nothing
needs cleaning up later.


## 2026-12-10 — Faster Messages and Calendar; bulk actions on conversations

- **Why it was slow:** the conversation list and the unread counts (the Messages badge in the menu, which
  runs on every page) checked "deleted?" by reading each email's `raw` JSON (full headers, several KB) for
  every message of the last 180 days. Measured on a copy with 40k messages: unread counts 621 → 69 ms,
  email conversation list 573 → 245 ms.
- **Fix:** `activities.trashed`, a stored generated column (`coalesce(raw,'{}') ? 'trashed'`) that Postgres
  keeps in step with `raw` on its own, plus a partial index on recent live messages. Nothing that sets
  "trashed" changes. Adding the column rewrites `activities` once during the migration (seconds).
- **Calendar:** the page now shows the CRM's jobs as soon as the database answers; Titan events (live
  CalDAV, up to the 8 s timeout) stream in after, with "Loading Titan events…" meanwhile.
- **Bulk actions:** ticking rows in the conversation list shows Mark as read / Mark as unread / Star /
  Unstar / Needs reply / No reply needed. Read, unread and stars are personal; Needs reply is the team's.
  "Mark as unread" moves the viewer's read marker to just before the newest incoming message, so a
  conversation with nothing incoming can't become unread.

## 2026-12-10 — Calendar back to loading Titan with the page; timing readout for Messages

- After #76 the live Calendar showed "This page didn't load" (no error code, so the failure was in the
  browser). It could not be reproduced on a local production build without real Titan data, so the
  streaming change from #76 is undone: the page waits for Titan again (up to 8 s), as before #76, which
  was known to work. The menu-badge speed fix from #76 stays.
- The error page now has a small "Details for Claude" section with the error message, so the next
  screenshot says what failed.
- `/inbox?timing=1` shows how long each step of Messages took on the server, so slowness on the live
  site can be pinned down from a screenshot (no access to Vercel logs from Claude's sessions).

## 2026-12-10 — Faster Calendar (reuse the Titan sign-in) and Messages (parallel reads)

- **Calendar:** every visit signed in to Titan's CalDAV from scratch (tsdav account discovery: three
  PROPFINDs one after another), twice (calendar list and events), before asking for the week's events.
  The signed-in client is now kept per server process for 10 minutes like the calendar list already was
  (never a failed sign-in; keyed by login and fetch function). A visit now costs one REPORT per calendar.
- **Messages:** the conversation list (with the open conversation), the small lookups (tags, team, phone
  lines, templates, counts) and the unread counts now run at the same time on separate connections
  instead of one after another. The unread count is read in parallel with "mark as read", so the
  just-opened conversation's unread messages are subtracted by hand.

## 2026-12-10 — Messages list shows the newest 60 conversations, with "Show more"
Staff reported Messages is slow to open and slow when clicking a conversation. Server time was
already ~160 ms; the cost was page weight: every open/click re-sent all (up to 500) conversation
rows, ~3.2 MB of HTML + RSC on the 40k-message test copy. The list now renders the newest 60 rows
(`LIST_PAGE`) plus a "Show more (N older)" link that adds 100 (`?n=`, capped at 500). The open
conversation is always kept in the rendered list, and tab counts / totals still cover every row.
Measured on the 40k copy: open 3.2 MB → 0.48 MB, clicking a conversation ≈ 0.6 MB.

## 2026-12-10 — Calendar shows every team member's Titan calendar
Staff asked for the team's calendars in the CRM, not only Jordan's. The web app now reads each
`TITAN_USER_N` / `TITAN_PASSWORD_N` login (the same mailbox logins the worker uses, N = 2…9) as an extra
CalDAV account, next to the main one (TITAN_CALDAV_* / TITAN_USER). On Calendar each calendar is named
"<first name> · <calendar>" (first name from the CRM profile with that email), every account is asked in
parallel with its own timeout, and one account failing only hides its own events. Events on any team
calendar can be edited from the CRM (all staff, as the team chose whole-team visibility). CRM visits are
still copied only to the main account's chosen calendar. Home "Today" uses your own calendar when it's
connected. The extra logins must be set on Vercel (web app), not only on Railway (worker).

## 2026-12-14 — Replying to group texts from the CRM

Jordan decided group texts should be answerable from Messages (2026-12-09 left it to him). One reply goes
to everyone in the group as a single group message.

- **Quo docs (API 2026-03-30 and v1 "Send a text message").** `to` is an array of up to 10 numbers; more
  than one sends a group message. The docs still don't say how a reply is matched to an existing group
  conversation, so we don't depend on it: our copy of the reply is saved with the group's own id.
- **Who it goes to is decided on the server** from the saved conversation (`lib/comms/group-reply.ts`),
  never from the browser. It is sent from the line the group is on, with no line picker, because a
  different line would start a different group.
- **Refused when:** the group is on the AIRnyc line; anyone in it is a contact marked do-not-contact
  (they are named); the group has more than 10 people; or we can't tell which line it is on. In each
  case the reply box says why and offers internal comments only.
- **Still a draft first** (CLAUDE.md rule 6): the reply is an `outbound_messages` row (new `group_key`
  column, migration 0058) approved by the person pressing Send, exactly like a one-to-one reply. Nothing
  is sent automatically. A failed send stays in Drafts & approvals, shown as "a group of N".
- The reply box spells it out: "Texting everyone in this group (3): …" and the button reads "Send to all".
- Not done: starting a new group text from the CRM, and attachments (Quo's API can't send media yet).

## 2026-12-16 — Quo contacts check (read-only)

Jordan asked for his Quo contacts to be cleaned up and organized. This session can't reach Quo, so the
check lives in the CRM (Tools → Quo contacts check, owner only) and uses the site's existing Quo key.

- **Read-only.** It lists contacts with `GET /v1/contacts` and nothing else; it never creates, edits or
  deletes a Quo contact, and it stores nothing (the report is rebuilt on each visit).
- **Why v1 and not the dated API (2026-03-30).** The v1 list returns each contact's phone numbers and
  emails inline (`defaultFields`). The dated `GET /contacts` returns only names; numbers and emails are
  separate per-contact requests, which would be hundreds of calls. v1 is marked deprecated, so this
  will need moving if Quo removes it. `maxResults` is required and capped at 50; paging is `pageToken`.
- **Known gap in Quo's docs.** They do not say whether contacts created inside the Quo app are returned
  by the API (only API- and integration-created ones are discussed). The page says so, so a low total
  isn't mistaken for a clean list.
- **What it reports** (`lib/quo/contacts-check.ts`, pure and unit-tested): the same number or email on
  several contacts, the same name twice, no name, no number, incomplete numbers, names that differ
  from the CRM for the same number, contacts in Quo but not the CRM, and CRM people missing from Quo.
  "Name differs" is deliberately loose (names agree if they share a word) to keep the list short.
- **Owner only** because the Quo list can include AIRnyc members' names and numbers, and this page is
  outside the logged AIRnyc access path. Fixes are made by hand in Quo; a one-click fix was left out
  on purpose (v1 update replaces the whole contact, so a mistake would wipe numbers).


## 2026-12-21 — Type tags follow each person's type

Team request: tag people by their type on the People page. The worker (`syncTypeTags`, hourly) keeps the
tags "Client", "Lead", "Past client", "Partner" and "Vendor / sub" in line with each contact's type (set by
hand, else worked out from jobs/company — `lib/contacts/kind.ts`). A type tag that no longer fits is removed,
so these five tag names are managed by the CRM; putting one on by hand is undone at the next sync. "Other"
gets no tag. Archived contacts lose their type tag.

## 2026-12-24 — Angi job requests no longer add a to-do

Jordan: Team to-dos was "constantly" filled with Angi job-request items and he doesn't want them.
Each Angi email added a "respond on Angi before it expires" task due in an hour (2026-12-07 entry),
and Angi sends many a day. `applyAngiLead` no longer adds the task; the Lead job, the person and the
"New lead" / "Angi" tags are unchanged, so requests are still found under Jobs and Tags → Angi.
Migration 0059 archives the Angi to-dos that were still open (archived, not deleted; done ones and
the jobs are untouched). Trade-off accepted: nothing in the CRM now nags about an Angi request
before it expires — Angi's own emails and app do that.

