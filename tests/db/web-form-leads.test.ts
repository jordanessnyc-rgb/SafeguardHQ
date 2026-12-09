/**
 * ess-nyc.com contact-form emails (sent from sales@ to sales@) → inbound email + Lead (source WEB_FORM)
 * with person, job, task and the "New lead"/"Website contact" tags. Nothing is sent to the visitor.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import MailComposer from "nodemailer/lib/mail-composer";
import * as s from "@/db/schema";
import { ingestEmail, type Uploader } from "@/lib/mail/ingest";
import { isWebFormEmail, parseWebFormEmail, webFormService } from "@/lib/mail/web-form";
import { hasTestDb, setupTestDb, type TestDb } from "../helpers/db";

// As it arrives (from the screenshot of the real email), plus the fields further down.
const BODY = `NEW CONTACT FORM SUBMISSION

Service: Other


CONTACT INFORMATION

Name: Ruvie- Test

Email: janeruvie@gmail.com [janeruvie@gmail.com]

Phone: 5551234566 [tel:5551234566]

Address: 101-41 109 Street, Queens NY

Message: Musty smell in the basement.
Can someone come this week?
`;
const raw = (o: { from?: string; subject?: string; text?: string }) =>
  new MailComposer({ from: o.from ?? "sales@ess-nyc.com", to: "sales@ess-nyc.com", subject: o.subject ?? "New Contact Form Submission - Other", text: o.text ?? BODY, messageId: `<${randomUUID()}@site.test>` })
    .compile()
    .build();

describe("website form email parsing", () => {
  it("recognizes the form email only from our own address", () => {
    expect(isWebFormEmail("sales@ess-nyc.com", "New Contact Form Submission - Other")).toBe(true);
    expect(isWebFormEmail("sales@ess-nyc.com", "Fwd: New Contact Form Submission - Mold")).toBe(true);
    expect(isWebFormEmail("someone@gmail.com", "New Contact Form Submission - Other")).toBe(false);
    expect(isWebFormEmail("sales@ess-nyc.com", "Re: proposal")).toBe(false);
  });

  it("reads the labelled fields, strips link echoes, keeps a multi-line message", () => {
    expect(parseWebFormEmail(BODY)).toEqual({
      name: "Ruvie- Test",
      email: "janeruvie@gmail.com",
      phone: "5551234566",
      address: "101-41 109 Street, Queens NY",
      unit: null,
      service: "Other",
      message: "Musty smell in the basement.\nCan someone come this week?",
    });
  });

  it("maps the service wording", () => {
    expect(webFormService("Other")).toBeNull();
    expect(webFormService("Mold Inspection")).toBe("MOLD_ASSESS");
    expect(webFormService("Asbestos Survey")).toBe("ASB_SURVEY");
    expect(webFormService("Lead Paint Inspection")).toBe("LEAD_RA");
    expect(webFormService("LL152 Gas Piping")).toBe("LL152");
    expect(webFormService("Parapet Inspection (LL126)")).toBe("LL126");
  });
});

describe.skipIf(!hasTestDb)("website form emails in the inbox", () => {
  let t: TestDb;
  const storage: Uploader = { upload: async () => {} };
  const ingest = (buf: Buffer) => t.db.transaction((tx) => ingestEmail(tx, buf, { mailbox: "sales@ess-nyc.com", storage }));
  beforeAll(async () => {
    t = await setupTestDb();
  });
  afterAll(async () => t?.close());

  it("becomes an inbound email filed under a new Lead with the website tags", async () => {
    const r = await ingest(await raw({}));
    expect(r.direction).toBe("INBOUND");
    expect(r.webForm).toMatchObject({ status: "created" });
    const [contact] = await t.db.select().from(s.contacts).where(eq(s.contacts.id, r.contactId!));
    expect(contact).toMatchObject({ firstName: "Ruvie-", lastName: "Test", emails: ["janeruvie@gmail.com"], phones: ["+15551234566"], source: "WEB_FORM" });
    const [job] = await t.db.select().from(s.jobs).where(eq(s.jobs.id, r.jobId!));
    expect(job).toMatchObject({ stage: "LEAD", source: "WEB_FORM", clientContactId: contact.id });
    expect(job.notes).toContain("Musty smell");
    expect(job.notes).toContain("Service picked on the website: Other");
    const [email] = await t.db.select().from(s.activities).where(eq(s.activities.id, r.activityId!));
    expect(email).toMatchObject({ type: "EMAIL_IN", direction: "INBOUND", contactId: contact.id, jobId: job.id, triageStatus: "AUTO", triageCategory: "NEW_LEAD" });
    const tags = await t.db.select({ name: s.tags.name }).from(s.jobTags).innerJoin(s.tags, eq(s.tags.id, s.jobTags.tagId)).where(eq(s.jobTags.jobId, job.id));
    expect(tags.map((x) => x.name).sort()).toEqual(["New lead", "Website contact"]);
    const tasks = await t.db.select().from(s.tasks).where(eq(s.tasks.jobId, job.id));
    expect(tasks).toHaveLength(1);
    // Never sent: any acknowledgment is a draft.
    const sent = await t.db.select().from(s.outboundMessages).where(eq(s.outboundMessages.contactId, contact.id));
    expect(sent.every((m) => m.status === "DRAFT")).toBe(true);
  });

  it("the same person submitting twice within minutes doesn't make a second job", async () => {
    const r = await ingest(await raw({}));
    expect(r.webForm).toMatchObject({ status: "duplicate" });
    const jobs = await t.db.select().from(s.jobs).where(eq(s.jobs.source, "WEB_FORM"));
    expect(jobs).toHaveLength(1);
  });

  it("a form email without contact details stays in the inbox for a person", async () => {
    const r = await ingest(await raw({ text: "NEW CONTACT FORM SUBMISSION\nService: Mold\nMessage: hi" }));
    expect(r.webForm).toEqual({ status: "unreadable" });
    const [email] = await t.db.select().from(s.activities).where(eq(s.activities.id, r.activityId!));
    expect(email).toMatchObject({ direction: "INBOUND", triageStatus: "PENDING" });
  });
});
