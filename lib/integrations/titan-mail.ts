/**
 * Titan email (SPEC §6.3). Verified 2026-09-24:
 *  - IMAP imap.titan.email:993 (TLS); SMTP smtp.titan.email:465 (TLS) or 587 (STARTTLS).
 *  - Third-party access: Webmail → Settings → "Enable Titan on Other Apps". Titan now supports
 *    application passwords with 2FA on — use one for crm@ess-nyc.com.
 *  - Docs conflict on whether SMTP sends are auto-copied to Sent, so the IMAP APPEND is behind
 *    MAIL_APPEND_TO_SENT (default on). Turn it off if Sent shows duplicates (RUNBOOK).
 *  - imapflow v2 does NOT auto-reconnect; the worker owns reconnection (worker/mail.ts).
 */
import { randomUUID } from "node:crypto";
import { ImapFlow } from "imapflow";
import nodemailer from "nodemailer";
import MailComposer from "nodemailer/lib/mail-composer";
import type { MailSender } from "@/lib/comms/outbound";

export type TitanConfig = {
  user: string;
  password: string;
  imapHost: string;
  imapPort: number;
  smtpHost: string;
  smtpPort: number;
  /** true = implicit TLS (Titan 465); false = STARTTLS (Titan 587). */
  smtpSecure: boolean;
  sentFolder: string;
  appendToSent: boolean;
  /** Also import this mailbox's Sent folder, so mail written in Titan/Outlook shows in the CRM. */
  readSent: boolean;
  /** One-time import of the last N days of mail already in the mailbox (0 = off). */
  historyDays: number;
  /** Local testing against a self-signed mail server (e.g. GreenMail). Never honoured in production. */
  allowSelfSigned: boolean;
};

export function titanConfigFromEnv(env = process.env): TitanConfig | null {
  if (!env.TITAN_USER || !env.TITAN_PASSWORD) return null;
  return {
    user: env.TITAN_USER,
    password: env.TITAN_PASSWORD,
    imapHost: env.TITAN_IMAP_HOST ?? "imap.titan.email",
    imapPort: Number(env.TITAN_IMAP_PORT ?? 993),
    smtpHost: env.TITAN_SMTP_HOST ?? "smtp.titan.email",
    smtpPort: Number(env.TITAN_SMTP_PORT ?? 465),
    smtpSecure: env.TITAN_SMTP_SECURE ? env.TITAN_SMTP_SECURE === "true" : Number(env.TITAN_SMTP_PORT ?? 465) !== 587,
    sentFolder: env.TITAN_SENT_FOLDER ?? "Sent",
    appendToSent: (env.MAIL_APPEND_TO_SENT ?? "true") !== "false",
    readSent: (env.TITAN_READ_SENT ?? "true") !== "false",
    historyDays: days(env.TITAN_HISTORY_DAYS),
    allowSelfSigned: env.MAIL_ALLOW_SELF_SIGNED_FOR_LOCAL_TESTING === "true" && env.NODE_ENV !== "production",
  };
}

/** TITAN_HISTORY_DAYS(_N): a whole number of days, capped at two years; anything else = off. */
function days(v: string | undefined): number {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) && n > 0 ? Math.min(n, 730) : 0;
}

/** Highest N checked for TITAN_USER_N / TITAN_PASSWORD_N. */
export const MAX_EXTRA_MAILBOXES = 9;

/**
 * Every mailbox the worker reads: TITAN_USER/TITAN_PASSWORD first (it also sends), then each team
 * member's own mailbox as TITAN_USER_2/TITAN_PASSWORD_2 … TITAN_USER_9/TITAN_PASSWORD_9. Extra
 * mailboxes share the host/port settings and are only read (never used to send). A pair with either
 * half missing is skipped; a repeated address is read once.
 */
export function titanConfigsFromEnv(env = process.env): TitanConfig[] {
  const primary = titanConfigFromEnv(env);
  if (!primary) return [];
  const out = [primary];
  for (let n = 2; n <= MAX_EXTRA_MAILBOXES; n++) {
    const user = env[`TITAN_USER_${n}`]?.trim();
    const password = env[`TITAN_PASSWORD_${n}`];
    if (!user || !password) continue;
    if (out.some((c) => c.user.toLowerCase() === user.toLowerCase())) continue;
    out.push({ ...primary, user, password, historyDays: days(env[`TITAN_HISTORY_DAYS_${n}`]) });
  }
  return out;
}

export function imapClient(cfg: TitanConfig): ImapFlow {
  return new ImapFlow({
    host: cfg.imapHost,
    port: cfg.imapPort,
    secure: true,
    auth: { user: cfg.user, pass: cfg.password },
    ...(cfg.allowSelfSigned ? { tls: { rejectUnauthorized: false } } : {}),
    logger: false,
    // IDLE is used automatically when a mailbox is open; if Titan lacks IDLE, imapflow polls
    // with NOOP at this interval (SPEC: "fall back to polling every 60s").
    maxIdleTime: 60_000,
    // Re-enter IDLE 1s after each command (default 15s) so a message arriving right after a fetch
    // is announced promptly instead of waiting for the next IDLE cycle.
    autoIdleDelay: 1_000,
  });
}

/** Builds the exact RFC822 bytes once, sends them over SMTP, then files the same bytes in Sent. */
export type OutgoingMail = {
  from: string;
  to: string;
  cc?: string[];
  subject: string;
  text: string;
  inReplyTo?: string | null;
  /** Earlier Message-IDs in the thread (newest last); In-Reply-To is added if missing. */
  references?: string[];
  attachments?: { filename: string; content: Buffer; contentType?: string }[];
};

export async function buildMessage(msg: OutgoingMail) {
  const domain = msg.from.split("@")[1] ?? "ess-nyc.com";
  const messageId = `<${randomUUID()}@${domain}>`;
  const references = [...(msg.references ?? []), ...(msg.inReplyTo && !(msg.references ?? []).includes(msg.inReplyTo) ? [msg.inReplyTo] : [])];
  const raw = await new MailComposer({
    from: msg.from,
    to: msg.to,
    ...(msg.cc?.length ? { cc: msg.cc } : {}),
    subject: msg.subject,
    text: msg.text,
    messageId,
    ...(msg.inReplyTo ? { inReplyTo: msg.inReplyTo } : {}),
    ...(references.length ? { references } : {}),
    ...(msg.attachments?.length ? { attachments: msg.attachments } : {}),
  })
    .compile()
    .build();
  return { messageId, raw };
}

export function titanSender(cfg: TitanConfig): MailSender {
  const transport = nodemailer.createTransport({
    host: cfg.smtpHost,
    port: cfg.smtpPort,
    secure: cfg.smtpSecure,
    requireTLS: !cfg.smtpSecure, // STARTTLS is mandatory when not implicit TLS — never send in clear
    auth: { user: cfg.user, pass: cfg.password },
    ...(cfg.allowSelfSigned ? { tls: { rejectUnauthorized: false } } : {}),
  });
  return {
    async send(msg) {
      const { messageId, raw } = await buildMessage(msg);
      // Envelope sender is the authenticated mailbox; From: may be sales@ (needs send-as — RUNBOOK).
      await transport.sendMail({ envelope: { from: cfg.user, to: [msg.to, ...(msg.cc ?? [])] }, raw });
      if (cfg.appendToSent) {
        const imap = imapClient(cfg);
        try {
          await imap.connect();
          await imap.append(cfg.sentFolder, raw, ["\\Seen"]);
        } catch (e) {
          // The message went out; a failed Sent copy is logged, not fatal.
          console.error("[mail] append to Sent failed", (e as Error).message);
        } finally {
          await imap.logout().catch(() => undefined);
        }
      }
      return { messageId };
    },
  };
}

export function mailSenderFromEnv(): MailSender | null {
  const cfg = titanConfigFromEnv();
  return cfg ? titanSender(cfg) : null;
}
