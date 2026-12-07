/**
 * Angi job-request emails → Lead job (source ANGI) + person + "New lead"/"Angi" tags + task.
 * A reminder about the same opportunity must not add a second job; nothing is sent to the customer.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import MailComposer from "nodemailer/lib/mail-composer";
import * as s from "@/db/schema";
import { ingestEmail, type Uploader } from "@/lib/mail/ingest";
import { isAngiLead, parseAngiLead, serviceFor } from "@/lib/mail/angi";
import { createUser, hasTestDb, setupTestDb, type TestDb } from "../helpers/db";

const URL1 = "https://office.angi.com/app/h/160083317/opportunities?sroid=333144323&entityID=160083317";
const raw = (o: { from?: string; subject: string; text: string; html?: string }) =>
  new MailComposer({ from: o.from ?? "Angi <leads@angi.com>", to: "sales@ess-nyc.com", subject: o.subject, text: o.text, ...(o.html ? { html: o.html } : {}), messageId: `<${randomUUID()}@angi.test>` })
    .compile()
    .build();

describe("Angi lead parsing", () => {
  it("recognizes Angi job requests, not their other mail", () => {
    expect(isAngiLead("leads@angi.com", "Job Request from an Angi customer; expires soon!")).toBe(true);
    expect(isAngiLead("noreply@mail.angi.com", "New lead: Mold Inspection")).toBe(true);
    expect(isAngiLead("pro@homeadvisor.com", "You have a new opportunity")).toBe(true);
    expect(isAngiLead("billing@angi.com", "Your Angi invoice for the lead")).toBe(false);
    expect(isAngiLead("someone@gmail.com", "Job Request from an Angi customer")).toBe(false);
    expect(isAngiLead("leads@notangi.com", "Job Request")).toBe(false);
  });

  it("reads labelled fields and the opportunity link", () => {
    const l = parseAngiLead(
      "Job Request from an Angi customer; expires soon!",
      `Customer: Jane Smith\nPhone: (718) 555-0199\nEmail: jane@example.com\nService: Mold Inspection & Testing\nLocation: Astoria, NY 11103\nDetails: Black spots in the bathroom\nView it here: ${URL1}\nQuestions? Call Angi support at 877-947-3639`,
    );
    expect(l).toMatchObject({ opportunityId: "333144323", url: URL1, name: "Jane Smith", phone: "+17185550199", email: "jane@example.com", service: "Mold Inspection & Testing", location: "Astoria, NY 11103" });
  });

  it("takes the link from the HTML and leaves unknown fields empty", () => {
    const l = parseAngiLead("Job Request from an Angi customer; expires soon!", "A customer near you needs a pro. View job", `<a href="${URL1.replace(/&/g, "&amp;")}">View job</a> <a href="https://www.angi.com/help">Help</a>`);
    expect(l.url).toBe(URL1);
    expect(l.opportunityId).toBe("333144323");
    expect(l.name).toBeNull();
    expect(l.phone).toBeNull();
  });

  it("guesses the ESS service", () => {
    expect(serviceFor("Mold Inspection")).toEqual({ code: "MOLD_ASSESS", confident: true });
    expect(serviceFor("Asbestos testing")).toEqual({ code: "ASB_SURVEY", confident: true });
    expect(serviceFor("Lead paint inspection").code).toBe("LEAD_RA");
    expect(serviceFor("Gas line inspection").code).toBe("LL152");
    expect(serviceFor("Handyman")).toEqual({ code: "MOLD_ASSESS", confident: false });
  });
});

describe.skipIf(!hasTestDb)("Angi emails in the inbox", () => {
  let t: TestDb;
  const storage: Uploader = { upload: async () => {} };
  const ingest = (buf: Buffer) => t.db.transaction((tx) => ingestEmail(tx, buf, { mailbox: "sales@ess-nyc.com", storage }));
  const tagNames = async (link: "contact" | "job", id: string) =>
    (link === "job"
      ? await t.db.select({ n: s.tags.name }).from(s.jobTags).innerJoin(s.tags, eq(s.tags.id, s.jobTags.tagId)).where(eq(s.jobTags.jobId, id))
      : await t.db.select({ n: s.tags.name }).from(s.contactTags).innerJoin(s.tags, eq(s.tags.id, s.contactTags.tagId)).where(eq(s.contactTags.contactId, id))
    ).map((r) => r.n).sort();

  beforeAll(async () => {
    t = await setupTestDb();
    await createUser(t, "OWNER");
  });
  afterAll(async () => t?.close());

  it("a bare job request becomes a tagged Lead job with a task, and its reminder doesn't duplicate it", async () => {
    const first = await ingest(await raw({ subject: "Job Request from an Angi customer; expires soon!", text: `Service: Mold Testing\nLocation: Queens, NY 11377\n${URL1}` }));
    expect(first.angi?.created).toBe(true);
    const [job] = await t.db.select().from(s.jobs).where(eq(s.jobs.id, first.angi!.jobId));
    expect(job).toMatchObject({ stage: "LEAD", source: "ANGI", serviceCode: "MOLD_ASSESS", clientContactId: null });
    expect(job.title).toBe("Angi: Mold Testing — Queens, NY 11377");
    expect(job.notes).toContain(URL1);
    expect(await tagNames("job", job.id)).toEqual(["Angi", "New lead"]);
    const tasks = await t.db.select().from(s.tasks).where(eq(s.tasks.jobId, job.id));
    expect(tasks).toHaveLength(1);
    expect(tasks[0].title).toMatch(/respond on Angi before it expires/);
    const [a] = await t.db.select().from(s.activities).where(eq(s.activities.id, first.activityId!));
    expect(a).toMatchObject({ jobId: job.id, triageStatus: "AUTO", triageCategory: "NEW_LEAD" });

    // Reminder / customer details after accepting: same job, now with the person, tagged too.
    const second = await ingest(await raw({ subject: "New lead from Angi: Mold Testing", text: `Customer name: Sam Lee\nPhone: 718-555-0142\n${URL1}` }));
    expect(second.angi).toMatchObject({ created: false, jobId: job.id });
    const [after] = await t.db.select().from(s.jobs).where(eq(s.jobs.id, job.id));
    expect(after.clientContactId).toBe(second.angi!.contactId);
    const [person] = await t.db.select().from(s.contacts).where(eq(s.contacts.id, after.clientContactId!));
    expect(person).toMatchObject({ firstName: "Sam", lastName: "Lee", phones: ["+17185550142"], source: "ANGI" });
    expect(await tagNames("contact", person.id)).toEqual(["Angi", "New lead"]);
    expect(await t.db.select().from(s.tasks).where(eq(s.tasks.jobId, job.id))).toHaveLength(1);
    // Nothing goes out to the customer.
    expect(await t.db.select().from(s.outboundMessages)).toHaveLength(0);
  });

  it("an existing person is reused, not duplicated", async () => {
    const [known] = await t.db.insert(s.contacts).values({ firstName: "Ana", lastName: "Diaz", emails: ["ana@example.com"] }).returning();
    const out = await ingest(await raw({ subject: "Job Request from an Angi customer; expires soon!", text: `Name: Ana Diaz\nEmail: ana@example.com\nService: Asbestos testing\nhttps://office.angi.com/app/h/1/opportunities?sroid=999000111` }));
    expect(out.angi?.contactId).toBe(known.id);
    const [job] = await t.db.select().from(s.jobs).where(eq(s.jobs.id, out.angi!.jobId));
    expect(job).toMatchObject({ clientContactId: known.id, serviceCode: "ASB_SURVEY" });
  });

  it("ignores mail that isn't an Angi job request", async () => {
    const out = await ingest(await raw({ subject: "Your Angi invoice", text: "Amount due" }));
    expect(out.angi).toBeUndefined();
  });
});
