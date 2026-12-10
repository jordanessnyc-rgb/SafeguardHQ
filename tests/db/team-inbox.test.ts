/**
 * Team inbox & internal chat: My inbox (received + sent + my texts + assigned) / Unassigned views, conversation assignment (thread-wide),
 * internal notes (never outbound, blocked on AIRnyc), @mention notifications, team chat unread counts,
 * and RLS. The mention parser is tested without a database.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import * as s from "@/db/schema";
import { mentionedIds, splitMentions } from "@/lib/team/mentions";
import { loadContactPanel } from "@/lib/team/contact-panel";
import { filterConversations, listConversations, loadThread, markConversationRead, markConversationUnread, needsReply, setNeedsReply, setStars, toggleStar, unreadByChannel } from "@/lib/team/conversations";
import { loadTagged, markMentionsSeen } from "@/lib/inbox/flags";
import { conversationKey, keySql, addInternalNote, assignConversation, notesFor, postTeamMessage, teamMembers, unreadForNav, viewWhere } from "@/lib/team/inbox";
import { createUser, hasTestDb, pgError, setupTestDb, type TestDb, type TestUser } from "../helpers/db";

describe("@mentions (no database)", () => {
  const members = [
    { id: "a", name: "Maria Lopez" },
    { id: "b", name: "Jordan Adhami" },
    { id: "c", name: "Maria Chen" },
    { id: "d", name: "Sam" },
  ];
  it("matches full names, and first names only when they're unique", () => {
    expect(mentionedIds("@Jordan can you call them? cc @maria lopez", members)).toEqual(["b", "a"]);
    expect(mentionedIds("@Maria please check", members)).toEqual([]); // two Marias: needs the full name
    expect(mentionedIds("thanks @sam!", members)).toEqual(["d"]);
  });
  it("ignores emails and partial words, and never notifies the author", () => {
    expect(mentionedIds("write to sam@example.com or @Samantha", members)).toEqual([]);
    expect(mentionedIds("@Jordan Adhami and @Jordan", members, "b")).toEqual([]);
  });
  it("splits text for highlighting", () => {
    expect(splitMentions("Hi @Sam, see this", members)).toEqual([{ text: "Hi " }, { text: "@Sam", memberId: "d" }, { text: ", see this" }]);
  });
});

describe.skipIf(!hasTestDb)("team inbox & internal chat", () => {
  let t: TestDb;
  let owner: TestUser;
  let va: TestUser;
  let va2: TestUser;
  let field: TestUser;
  let jobId: string;

  beforeAll(async () => {
    t = await setupTestDb();
    owner = await createUser(t, "OWNER");
    va = await createUser(t, "VA");
    va2 = await createUser(t, "VA");
    field = await createUser(t, "FIELD");
    await t.pool.query(`update public.profiles set full_name = 'Jordan Adhami' where user_id = $1`, [owner.id]);
    await t.pool.query(`update public.profiles set full_name = 'Maria Lopez' where user_id = $1`, [va.id]);
    await t.pool.query(`update public.profiles set full_name = 'Sam Park' where user_id = $1`, [va2.id]);
    const [j] = await t.db.insert(s.jobs).values({ serviceCode: "LL152", pipelineKey: "INSPECTION", stage: "LEAD", assignedTo: va.id }).returning();
    jobId = j.id;
  });
  afterAll(async () => t?.close());

  const email = async (v: Partial<typeof s.activities.$inferInsert>) =>
    (await t.db.insert(s.activities).values({ type: "EMAIL_IN", direction: "INBOUND", subject: "Access", body: "Hello", ...v }).returning())[0];
  const ids = async (who: TestUser, view: "mine" | "unassigned") =>
    (await who.as((tx) => tx.select({ id: s.activities.id }).from(s.activities).where(and(inArray(s.activities.type, ["EMAIL_IN", "EMAIL_OUT", "SMS"]), viewWhere(view, { id: who.id, email: who.claims.email! }))))).map((r) => r.id).sort();
  const to = (...addresses: string[]) => ({ raw: { email: { from: { name: "PM", address: "pm@acme.test" }, to: addresses.map((address) => ({ name: "", address })), cc: [] } } });

  it("My inbox = what I received, what I sent, my text conversations and what's assigned to me", async () => {
    const toMaria = await email({ fromAddress: "pm1@one.test", ...to(va.claims.email!.toUpperCase()) }); // case doesn't matter
    // Sent from the CRM by Maria (approved_by), and sent from her own mailbox (from_address).
    const [crmSent] = await t.db.insert(s.activities).values({ type: "EMAIL_OUT", direction: "OUTBOUND", subject: "Quote", externalId: "<out-1@ess>", toAddress: "client@two.test" }).returning();
    await t.db.insert(s.outboundMessages).values({ channel: "EMAIL", status: "SENT", toAddress: "client@two.test", body: "Quote attached", externalId: "<out-1@ess>", approvedBy: va.id });
    const [mailboxSent] = await t.db.insert(s.activities).values({ type: "EMAIL_OUT", direction: "OUTBOUND", subject: "Re: access", fromAddress: va.claims.email!, toAddress: "super@three.test" }).returning();
    // Sam texted a tenant from the CRM; the tenant's reply is Sam's.
    await t.db.insert(s.outboundMessages).values({ channel: "SMS", status: "SENT", toAddress: "+19295550199", body: "Hi, confirming Friday", approvedBy: va2.id, sentAt: new Date() });
    const [reply] = await t.db.insert(s.activities).values({ type: "SMS", direction: "INBOUND", fromAddress: "+19295550199", body: "Yes Friday works" }).returning();
    // Assigned to Sam, with a later reply in the same thread.
    const first = await email({ fromAddress: "kevin@kevinco.test", ...to("sales@ess-nyc.com") });
    const later = await email({ fromAddress: "Kevin@kevinco.test", ...to("sales@ess-nyc.com") }); // same company, any case
    const loose = await email({ fromAddress: "priya@priya.test", ...to("sales@ess-nyc.com") });
    await va2.as(async (tx) => assignConversation(tx, { activity: first, assignee: va2.id, actor: { id: va2.id, name: "Sam Park" } }));

    expect(await ids(va, "mine")).toEqual([toMaria.id, crmSent.id, mailboxSent.id].sort());
    expect(await ids(va2, "mine")).toEqual([reply.id, first.id, later.id].sort());
    expect(await ids(va, "unassigned")).toEqual([loose.id]); // mail to sales@ nobody has taken
  });

  it("an assignment wins over who the email was sent to", async () => {
    const msg = await email({ fromAddress: "pm9@acme.test", ...to(va.claims.email!) });
    await owner.as(async (tx) => assignConversation(tx, { activity: msg, assignee: va2.id, actor: { id: owner.id, name: "Jordan Adhami" } }));
    expect(await ids(va2, "mine")).toContain(msg.id);
    expect(await ids(va, "mine")).not.toContain(msg.id);
    await t.db.delete(s.conversationAssignments).where(eq(s.conversationAssignments.conversationKey, conversationKey(msg)));
  });

  it("assigning someone else notifies them; unassigning removes it", async () => {
    const msg = await email({ fromAddress: "pm4@acme.test", subject: "Mold question", ...to("sales@ess-nyc.com") });
    await owner.as((tx) => assignConversation(tx, { activity: msg, assignee: va.id, actor: { id: owner.id, name: "Jordan Adhami" } }));
    const mine = await va.as((tx) => tx.select().from(s.notifications).where(eq(s.notifications.kind, "ASSIGNED")));
    expect(mine.map((n) => n.title)).toEqual(["Jordan Adhami assigned you “Mold question”"]);
    expect(mine[0].href).toBe(`/inbox?c=${encodeURIComponent("d:acme.test")}`); // one conversation per company
    await owner.as((tx) => assignConversation(tx, { activity: msg, assignee: null, actor: { id: owner.id, name: "Jordan Adhami" } }));
    expect((await ids(va, "unassigned"))).toContain(msg.id);
  });

  it("internal notes stay internal, show on the conversation and notify @mentions", async () => {
    const msg = await email({ fromAddress: "pm5@acme.test", jobId });
    const reply = await email({ fromAddress: "pm5@acme.test", jobId });
    const before = await t.db.select().from(s.outboundMessages);
    const r = await va.as(async (tx) => addInternalNote(tx, { activity: msg, body: "@Jordan Adhami they want Friday. @Sam can you confirm?", author: { id: va.id, name: "Maria Lopez" }, members: await teamMembers(tx) }));
    expect(r.mentions.sort()).toEqual([owner.id, va2.id].sort());

    // Same conversation from the reply's side; and nothing was queued to send.
    const notes = await owner.as((tx) => notesFor(tx, conversationKey(reply)));
    expect(notes.map((n) => n.authorId)).toEqual([va.id]);
    expect(await t.db.select().from(s.outboundMessages)).toHaveLength(before.length);
    const [row] = await t.db.select().from(s.activities).where(eq(s.activities.id, r.id));
    expect(row).toMatchObject({ type: "NOTE", direction: "INTERNAL", jobId });

    const sams = await va2.as((tx) => tx.select().from(s.notifications).where(eq(s.notifications.kind, "MENTION_NOTE")));
    expect(sams[0].title).toBe("Maria Lopez mentioned you on “Access”");
  });

  it("notes are refused on AIRnyc / sealed messages", async () => {
    const sealed = await email({ fromAddress: "pm6@acme.test", sensitive: true });
    const msg = await pgError(va.as(async (tx) => addInternalNote(tx, { activity: sealed, body: "member called back", author: { id: va.id, name: "Maria Lopez" }, members: [] })));
    expect(msg).toMatch(/AIRnyc/);
  });

  it("team chat: mentions notify, unread counts for others, posting reads the room", async () => {
    const before = { maria: await va.as((tx) => unreadForNav(tx, va.id)), sam: await va2.as((tx) => unreadForNav(tx, va2.id)) };
    await va.as(async (tx) => postTeamMessage(tx, { body: "Lunch order? @Sam Park", author: { id: va.id, name: "Maria Lopez" }, members: await teamMembers(tx) }));
    expect(await va.as((tx) => unreadForNav(tx, va.id))).toBe(before.maria); // your own message isn't unread
    // Sam: +1 for the new message; the chat mention isn't counted a second time.
    expect(await va2.as((tx) => unreadForNav(tx, va2.id))).toBe(before.sam + 1);
    const [mention] = await va2.as((tx) => tx.select().from(s.notifications).where(eq(s.notifications.kind, "MENTION_CHAT")));
    expect(mention.title).toBe("Maria Lopez mentioned you in Team chat");
  });

  it("client panel: details, open tasks, notes, appointments and documents (priced ones hidden from VAs)", async () => {
    const [c] = await t.db.insert(s.contacts).values({ firstName: "Dana", lastName: "Reyes", emails: ["dana@acme.test"], phones: ["+19295550100"] }).returning();
    const soon = new Date(Date.now() + 2 * 86_400_000);
    const [j] = await t.db.insert(s.jobs).values({ serviceCode: "LL152", pipelineKey: "INSPECTION", stage: "SCHEDULED", clientContactId: c.id, scheduledAt: soon }).returning();
    await t.db.insert(s.tasks).values([{ title: "Confirm access", contactId: c.id, dueAt: soon }, { title: "Old task", jobId: j.id, status: "DONE" }]);
    await t.db.insert(s.activities).values({ type: "NOTE", direction: "INTERNAL", contactId: c.id, body: "Prefers texts after 5pm" });
    await t.db.insert(s.documents).values([
      { jobId: j.id, kind: "REPORT", title: "LL152 report", storagePath: "jobs/r.pdf", storageBucket: "job-files" },
      { jobId: j.id, kind: "PROPOSAL", title: "Proposal with price", storagePath: "jobs/p.pdf", storageBucket: "job-files-pricing", containsPricing: true },
    ]);

    const asVa = await va.as((tx) => loadContactPanel(tx, c.id));
    expect(asVa?.contact).toMatchObject({ firstName: "Dana", lastName: "Reyes", emails: ["dana@acme.test"], phones: ["+19295550100"] });
    expect(asVa?.tasks.map((x) => x.title)).toEqual(["Confirm access"]); // done tasks don't show
    expect(asVa?.notes.map((x) => x.body)).toEqual(["Prefers texts after 5pm"]);
    expect(asVa?.appointments.map((x) => [x.jobNumber, x.upcoming])).toEqual([[j.jobNumber, true]]);
    expect(asVa?.documents.map((x) => x.title)).toEqual(["LL152 report"]);
    const asOwner = await owner.as((tx) => loadContactPanel(tx, c.id));
    expect(asOwner?.documents.map((x) => x.title).sort()).toEqual(["LL152 report", "Proposal with price"]);
  });

  it("conversation list: one row per person, unread since last opened, recent and starred", async () => {
    const [c] = await t.db.insert(s.contacts).values({ firstName: "Toby", lastName: "Oldaker", phones: ["+19295550177"] }).returning();
    const key = `c:${c.id}`;
    await t.db.insert(s.activities).values([
      { type: "SMS", direction: "INBOUND", contactId: c.id, fromAddress: "+19295550177", body: "Hello?", occurredAt: new Date(Date.now() - 60_000) },
      { type: "SMS", direction: "OUTBOUND", contactId: c.id, toAddress: "+19295550177", body: "Hi Toby!", occurredAt: new Date(Date.now() - 30_000) },
      { type: "SMS", direction: "INBOUND", contactId: c.id, fromAddress: "+19295550177", body: "Stop", occurredAt: new Date() },
    ]);
    let rows = await va.as((tx) => listConversations(tx, { me: va.id, channel: "phone" }));
    const toby = rows.find((r) => r.key === key)!;
    expect(toby).toMatchObject({ firstName: "Toby", unread: 2, starred: false, snippet: "Stop" });
    expect(rows.filter((r) => r.key === key)).toHaveLength(1);
    expect(filterConversations(rows, "team", "unread").map((r) => r.key)).toContain(key);
    // "Needs reply" is every conversation whose last message came from them.
    expect(filterConversations(rows, "team", "waiting").map((r) => r.key)).toEqual(rows.filter((r) => r.lastDirection === "INBOUND").map((r) => r.key));

    await va.as(async (tx) => {
      await markConversationRead(tx, va.id, [key], "phone");
      expect(await toggleStar(tx, va.id, key)).toBe(true);
    });
    rows = await va.as((tx) => listConversations(tx, { me: va.id, channel: "phone" }));
    expect(rows.find((r) => r.key === key)).toMatchObject({ unread: 0, starred: true });
    expect(filterConversations(rows, "team", "recent").map((r) => r.key)).toEqual([key]);
    expect(filterConversations(rows, "team", "starred").map((r) => r.key)).toEqual([key]);
    // Stars and reads are personal.
    const theirs = await va2.as((tx) => listConversations(tx, { me: va2.id, channel: "phone" }));
    expect(theirs.find((r) => r.key === key)).toMatchObject({ unread: 2, starred: false });
    expect(await va2.as((tx) => tx.select().from(s.conversationStars))).toHaveLength(0);
  });

  it("Needs reply: automatic when they wrote last, plus 'Needs reply' / 'No reply needed' by hand for the team", async () => {
    const [a] = await t.db.insert(s.contacts).values({ firstName: "Nora", lastName: "Newsletter", phones: ["+19295550201"] }).returning();
    const [b] = await t.db.insert(s.contacts).values({ firstName: "Omar", lastName: "Outbound", phones: ["+19295550202"] }).returning();
    const ka = `c:${a.id}`;
    const kb = `c:${b.id}`;
    const ago = (min: number) => new Date(Date.now() - min * 60_000);
    await t.db.insert(s.activities).values([
      { type: "SMS", direction: "INBOUND", contactId: a.id, fromAddress: "+19295550201", body: "Promo!", occurredAt: ago(10) },
      { type: "SMS", direction: "OUTBOUND", contactId: b.id, toAddress: "+19295550202", body: "We'll call you", occurredAt: ago(10) },
    ]);
    const waiting = async (who = va) => filterConversations(await who.as((tx) => listConversations(tx, { me: who.id, channel: "phone" })), "team", "waiting").map((r) => r.key);
    expect(await waiting()).toContain(ka);
    expect(await waiting()).not.toContain(kb);

    // Taken out / put in by hand — shared with the whole team.
    await va.as(async (tx) => {
      await setNeedsReply(tx, va.id, ka, false);
      await setNeedsReply(tx, va.id, kb, true);
    });
    expect(await waiting(va2)).not.toContain(ka);
    expect(await waiting(va2)).toContain(kb);

    // A new message from them brings a dismissed one back; our reply clears a hand-set one.
    await t.db.insert(s.activities).values([
      { type: "SMS", direction: "INBOUND", contactId: a.id, fromAddress: "+19295550201", body: "Actually, a question", occurredAt: new Date(Date.now() + 1_000) },
      { type: "SMS", direction: "OUTBOUND", contactId: b.id, toAddress: "+19295550202", body: "Called, all set", occurredAt: new Date(Date.now() + 1_000) },
    ]);
    expect(await waiting()).toContain(ka);
    expect(await waiting()).not.toContain(kb);
    expect(await field.as((tx) => tx.select().from(s.conversationReplyState))).toHaveLength(0);
    expect(needsReply({ lastDirection: "OUTBOUND", lastAt: ago(5), replyFlag: true, replyFlagAt: ago(1) })).toBe(true);
    expect(needsReply({ lastDirection: "INBOUND", lastAt: ago(5), replyFlag: false, replyFlagAt: ago(1) })).toBe(false);
  });

  it("bulk: mark read / unread, star / unstar and Needs reply on several conversations at once", async () => {
    const mk = async (n: number) => (await t.db.insert(s.contacts).values({ firstName: "Bulk", lastName: `P${n}`, phones: [`+1929555030${n}`] }).returning())[0];
    const [a, b, c] = [await mk(1), await mk(2), await mk(3)];
    const keys = [a, b, c].map((x) => `c:${x.id}`);
    const ago = (min: number) => new Date(Date.now() - min * 60_000);
    await t.db.insert(s.activities).values([
      ...[a, b].map((x, i) => ({ type: "SMS" as const, direction: "INBOUND" as const, contactId: x.id, fromAddress: x.phones![0], body: `Hi ${i}`, occurredAt: ago(30) })),
      { type: "SMS" as const, direction: "OUTBOUND" as const, contactId: c.id, toAddress: c.phones![0], body: "We texted first", occurredAt: ago(30) },
    ]);
    const rows = async () => new Map((await va.as((tx) => listConversations(tx, { me: va.id, channel: "phone" }))).filter((r) => keys.includes(r.key)).map((r) => [r.key, r]));

    await va.as((tx) => markConversationRead(tx, va.id, keys, "phone"));
    expect([...(await rows()).values()].map((r) => r.unread)).toEqual([0, 0, 0]);
    // Unread again: only the ones with an incoming message (c has nothing to be unread).
    await va.as((tx) => markConversationUnread(tx, va.id, keys, "phone"));
    let r = await rows();
    expect([keys[0], keys[1], keys[2]].map((k) => r.get(k)!.unread)).toEqual([1, 1, 0]);
    // Personal: someone else's read state is untouched.
    expect((await va2.as((tx) => listConversations(tx, { me: va2.id, channel: "phone" }))).find((x) => x.key === keys[0])!.unread).toBe(1);

    await va.as((tx) => setStars(tx, va.id, keys, true));
    await va.as((tx) => setStars(tx, va.id, keys, true)); // twice is fine
    r = await rows();
    expect(keys.every((k) => r.get(k)!.starred)).toBe(true);
    await va.as((tx) => setStars(tx, va.id, [keys[0]], false));
    r = await rows();
    expect(keys.map((k) => r.get(k)!.starred)).toEqual([false, true, true]);

    await va.as((tx) => setNeedsReply(tx, va.id, keys, false));
    r = await rows();
    expect(keys.map((k) => needsReply(r.get(k)!))).toEqual([false, false, false]);
    await va.as((tx) => setNeedsReply(tx, va.id, keys, true));
    r = await rows();
    expect(keys.map((k) => needsReply(r.get(k)!))).toEqual([true, true, true]);
  });

  it("thread: messages and internal comments in order", async () => {
    const [c] = await t.db.insert(s.contacts).values({ firstName: "Lisa", lastName: "Miller" }).returning();
    const [m1] = await t.db.insert(s.activities).values({ type: "EMAIL_IN", direction: "INBOUND", contactId: c.id, subject: "Credit", body: "What's the credit?", occurredAt: new Date(Date.now() - 120_000) }).returning();
    await va.as(async (tx) => addInternalNote(tx, { activity: m1, body: "Check with Jordan", author: { id: va.id, name: "Maria Lopez" }, members: await teamMembers(tx) }));
    await t.db.insert(s.activities).values({ type: "EMAIL_OUT", direction: "OUTBOUND", contactId: c.id, subject: "Re: Credit", body: "It's $200", occurredAt: new Date(Date.now() + 60_000) });
    const thread = await owner.as((tx) => loadThread(tx, `c:${c.id}`, "email"));
    expect(thread.map((i) => (i.kind === "note" ? `note:${i.body}` : i.a.subject))).toEqual(["Credit", "note:Check with Jordan", "Re: Credit"]);
  });

  it("email and phone are separate: lists, threads, unread counts and read markers", async () => {
    const [c] = await t.db.insert(s.contacts).values({ firstName: "Split", lastName: "Channel", phones: ["+19295550188"], emails: ["split@both.test"] }).returning();
    const key = `c:${c.id}`;
    const ago = (min: number) => new Date(Date.now() - min * 60_000);
    await t.db.insert(s.activities).values([
      { type: "EMAIL_IN", direction: "INBOUND", contactId: c.id, fromAddress: "split@both.test", subject: "Quote?", body: "Email one", occurredAt: ago(50) },
      { type: "EMAIL_IN", direction: "INBOUND", contactId: c.id, fromAddress: "split@both.test", subject: "Re: Quote?", body: "Email two", occurredAt: ago(40) },
      { type: "SMS", direction: "INBOUND", contactId: c.id, fromAddress: "+19295550188", body: "Text one", occurredAt: ago(30) },
      { type: "CALL", direction: "INBOUND", contactId: c.id, fromAddress: "+19295550188", body: null, occurredAt: ago(20) },
    ]);
    const lists = () =>
      va.as(async (tx) => ({
        email: (await listConversations(tx, { me: va.id, channel: "email" })).find((r) => r.key === key),
        phone: (await listConversations(tx, { me: va.id, channel: "phone" })).find((r) => r.key === key),
        unread: await unreadByChannel(tx, va.id),
      }));
    const before = await lists();
    // The same person is one row on each side, built only from that side's messages.
    expect(before.email).toMatchObject({ unread: 2, lastType: "EMAIL_IN", snippet: "Email two" });
    expect(before.phone).toMatchObject({ unread: 2, lastType: "CALL" });

    const threads = await va.as(async (tx) => ({ email: await loadThread(tx, key, "email"), phone: await loadThread(tx, key, "phone") }));
    const types = (th: typeof threads.email) => th.flatMap((i) => (i.kind === "message" ? [i.a.type] : []));
    expect(types(threads.email)).toEqual(["EMAIL_IN", "EMAIL_IN"]);
    expect(types(threads.phone)).toEqual(["SMS", "CALL"]);

    // Reading the emails leaves the texts and calls unread, and the totals follow.
    await va.as((tx) => markConversationRead(tx, va.id, [key], "email"));
    const after = await lists();
    expect(after.email?.unread).toBe(0);
    expect(after.phone?.unread).toBe(2);
    expect(after.unread.email).toBe(before.unread.email - 2);
    expect(after.unread.phone).toBe(before.unread.phone);

    // A read marker saved before the split (no channel suffix) counts for both sides.
    await t.db.insert(s.conversationReads).values({ userId: va2.id, conversationKey: key, lastReadAt: new Date() });
    const legacy = await va2.as(async (tx) => [
      (await listConversations(tx, { me: va2.id, channel: "email" })).find((r) => r.key === key)?.unread,
      (await listConversations(tx, { me: va2.id, channel: "phone" })).find((r) => r.key === key)?.unread,
    ]);
    expect(legacy).toEqual([0, 0]);
  });

  it("RLS: field staff see nothing; you can't post as someone else or read others' notifications", async () => {
    expect(await field.as((tx) => tx.select().from(s.teamMessages))).toHaveLength(0);
    expect(await field.as((tx) => tx.select().from(s.conversationAssignments))).toHaveLength(0);
    const spoof = await pgError(va.as((tx) => tx.insert(s.teamMessages).values({ authorId: owner.id, body: "pretending" })));
    expect(spoof).toMatch(/row-level security/);
    const theirs = await va.as((tx) => tx.select().from(s.notifications).where(eq(s.notifications.userId, owner.id)));
    expect(theirs).toHaveLength(0);
  });

  it("only the author or the owner can delete a chat message", async () => {
    const [m] = await va.as((tx) => tx.insert(s.teamMessages).values({ authorId: va.id, body: "typo" }).returning());
    const byOther = await va2.as((tx) => tx.update(s.teamMessages).set({ deletedAt: new Date() }).where(eq(s.teamMessages.id, m.id)).returning());
    expect(byOther).toHaveLength(0);
    const byOwner = await owner.as((tx) => tx.update(s.teamMessages).set({ deletedAt: new Date() }).where(eq(s.teamMessages.id, m.id)).returning());
    expect(byOwner).toHaveLength(1);
  });

  it("conversation tabs: Not in CRM, and @ Mentions from an internal comment until it's opened", async () => {
    const [c] = await t.db.insert(s.contacts).values({ firstName: "Tabby", lastName: "Known" }).returning();
    const known = await email({ fromAddress: "tabby@known.test", contactId: c.id, subject: "Known" });
    const stranger = await email({ fromAddress: "who@stranger.test", subject: "Stranger" });
    const members = await owner.as((tx) => teamMembers(tx));
    await owner.as((tx) => addInternalNote(tx, { activity: stranger, body: "@Maria can you call them?", author: { id: owner.id, name: "Jordan Adhami" }, members }));
    const tabs = async () =>
      va.as(async (tx) => {
        const all = await listConversations(tx, { me: va.id, channel: "email" });
        const tg = await loadTagged(tx, va.id);
        const keys = new Set(tg.unseen.length ? (await tx.select({ key: keySql }).from(s.activities).where(inArray(s.activities.id, tg.unseen))).map((r) => r.key) : []);
        return { unknown: filterConversations(all, "team", "unknown").map((r) => r.key), mentions: filterConversations(all, "team", "mentions", keys).map((r) => r.key) };
      });
    const before = await tabs();
    expect(before.unknown).toContain(conversationKey(stranger));
    expect(before.unknown).not.toContain(conversationKey(known));
    expect(before.mentions).toEqual([conversationKey(stranger)]);
    await va.as((tx) => markMentionsSeen(tx, va.id, [stranger.id])); // opening the conversation
    expect((await tabs()).mentions).toEqual([]);
  });
});
