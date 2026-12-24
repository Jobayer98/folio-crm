import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { MailboxSync } from "../dist/communication/sync.js";
import { EventConsumer } from "../dist/platform/public.js";
import { FAKEMAIL_SECRET, fakeMailbox } from "./fake-mailbox.mjs";
import { client, startStack } from "./stack.mjs";
import { startWeb } from "./web-server.mjs";
import { freePort } from "./free-port.mjs";

const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const W = "/api/v1/workspaces/{workspaceId}";

// TC-COM-009 (AC-COM-022, timeline part; AC-COM-008 for timelines and search) and TC-COM-008 (record tab): emails on
// records, their timelines and in the header's search, always inside the reader's conversation scope.
test("TC-COM-009 emails on records, timelines and in search", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_communication_records_test");
  process.env.SECRET_KEYS = `1:${randomBytes(32).toString("base64")}`;
  process.env.SECRET_KEY_CURRENT = "1";
  process.env.FAKEMAIL_APP_ID = "fake-app";
  process.env.FAKEMAIL_WEBHOOK_SECRET = FAKEMAIL_SECRET;
  const fake = fakeMailbox();
  const app = await createApp(fake.TestRoot);
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const base = await app.getUrl();
  const call = await client(base);
  const owner = await user("Priya Nair");
  const hana = await user("Hana Kobayashi");
  const daniel = await user("Daniel Reyes");
  const outsider = await user("Otis Out");
  const ws = await workspace("Lantern Bay Supply", [{ user: owner, role: "OWNER" }, { user: hana, role: "REP" }, { user: daniel, role: "REP" }]);
  await workspace("Elsewhere", [{ user: outsider, role: "OWNER" }]);
  const [, hanaId] = ws.memberships;
  const raw = (method, rest, as, { body, query = "", values = {} } = {}) => {
    const path = Object.entries({ workspaceId: ws.id, ...values }).reduce((p, [k, v]) => p.replace(`{${k}}`, v), `${W}${rest}`);
    return call(method, `${W}${rest}`, { path: `${path}${query}`, as, ...(body ? { body } : {}) });
  };
  const ok = async (promise, status = 200) => {
    const res = await promise;
    assert.equal(res.status, status, JSON.stringify(res.body));
    return res.body;
  };
  const started = (await ok(raw("POST", "/channel-accounts/connect", owner, { body: { provider: "fakemail", kind: "SHARED" } }))).data;
  const state = new URL(started.authorizationUrl).searchParams.get("state");
  await fetch(`${base}/api/v1/oauth/fakemail/callback?${new URLSearchParams({ state, code: "sales" })}`, { redirect: "manual", headers: { Cookie: owner.cookie } });
  const [account] = (await ok(raw("GET", "/channel-accounts", owner))).data;
  const inbox = (await ok(raw("POST", "/inboxes", owner, { body: { name: "Sales" } }), 201)).data;
  const fed = (await ok(raw("PUT", "/inboxes/{inboxId}/channels", owner, { body: { expectedVersion: inbox.version, channelAccountIds: [account.id] }, values: { inboxId: inbox.id } }))).data;
  await ok(raw("PUT", "/inboxes/{inboxId}/members", owner, { body: { expectedVersion: fed.version, membershipIds: [hanaId] }, values: { inboxId: inbox.id } }));
  const create = async (rest, as, body) => (await ok(raw("POST", rest, as, { body }), 201)).data;
  const company = await create("/companies", hana, { name: "Harborline Freight" });
  const mei = await create("/contacts", hana, { firstName: "Mei", lastName: "Tanaka", email: "mei@harborline.test", companyId: company.id });
  const owen = await create("/contacts", daniel, { firstName: "Owen", lastName: "Pritchard", email: "owen@summit.test" });
  const lead = await create("/leads", hana, { firstName: "Lee", lastName: "Lead", email: "lee@prospect.test" });
  const pipeline = await create("/pipelines", owner, { name: "Sales", stages: [{ name: "New", category: "OPEN", probability: 25 }, { name: "Won", category: "WON", probability: 100 }, { name: "Lost", category: "LOST", probability: 0 }] });
  const stage = pipeline.stages.find((entry) => entry.category === "OPEN");
  const deal = await create("/deals", hana, { title: "Cold-chain pilot", amount: "100.00", pipelineId: pipeline.id, stageId: stage.id, contacts: [{ contactId: mei.id, isPrimary: true }] });
  const lonely = await create("/deals", hana, { title: "No people", amount: "1.00", pipelineId: pipeline.id, stageId: stage.id });

  const at = (minute) => new Date(Date.UTC(2026, 11, 1, 9, minute)).toISOString();
  const letter = (address, minute, fields) => fake.mail({ from: { address, name: fields.name }, to: [{ address: account.address }], sentAt: at(minute), ...fields });
  fake.box(account.address).push(
    letter("mei@harborline.test", 1, { name: "Mei Tanaka", subject: "Liner sizes", text: "We need forty centimetre liners for the freezer.", threadId: "t-mei" }),
    letter("mei@harborline.test", 5, { name: "Mei Tanaka", subject: "Re: Liner sizes", text: "Any news about the zeppelin?", threadId: "t-mei" }),
    letter("owen@summit.test", 3, { subject: "Print proof", text: "The proof looks right." }),
    letter("lee@prospect.test", 4, { subject: "Interested", text: "Tell me more." }),
    letter("stranger@nowhere.test", 6, { subject: "Hello", text: "Do you know the zeppelin?" }),
  );
  await app.get(MailboxSync).sync({ workspaceId: ws.id, accountId: account.id });
  for (const row of (await admin.query("select id, workspace_id from outbox_events where type = 'platform.inbound-received' order by occurred_at, id")).rows) {
    await app.get(EventConsumer).consume({ eventId: row.id, handler: "platform.inbound-process", workspaceId: row.workspace_id });
  }
  const idOf = async (subject) => (await admin.query("select id from conversations where subject = $1", [subject])).rows[0].id;
  const thread = await idOf("Liner sizes");
  await ok(raw("POST", "/conversations/{conversationId}/notes", hana, { body: { body: "Secret margin note" }, values: { conversationId: thread } }), 201);
  await ok(raw("POST", "/activities", hana, { body: { type: "CALL", subject: "Called Mei", occurredAt: at(2), target: { type: "contact", id: mei.id } } }), 201);

  const about = (as, recordType, recordId) => raw("GET", "/conversations", as, { query: `?recordType=${recordType}&recordId=${recordId}` });
  const subjects = async (promise) => (await ok(promise)).data.map((item) => item.subject);

  await t.test("a record lists its conversations; a deal those of its contacts", async () => {
    assert.deepEqual(await subjects(about(hana, "CONTACT", mei.id)), ["Liner sizes"]);
    assert.deepEqual(await subjects(about(hana, "LEAD", lead.id)), ["Interested"]);
    assert.deepEqual(await subjects(about(hana, "COMPANY", company.id)), [], "nothing is linked to the company itself");
    assert.deepEqual(await subjects(about(hana, "DEAL", deal.id)), ["Liner sizes"]);
    assert.deepEqual(await subjects(about(hana, "DEAL", lonely.id)), []);
    assert.equal((await about(daniel, "DEAL", deal.id)).status, 404, "a deal Daniel cannot see");
    assert.equal((await about(hana, "DEAL", randomUUID())).status, 404);
    assert.equal((await about(outsider, "DEAL", deal.id)).status, 404);
  });

  const timeline = async (as, type, id, query = "") => ok(raw("GET", "/timeline", as, { query: `?targetType=${type}&targetId=${id}${query}` }));

  await t.test("AC-COM-022: timelines hold the emails, in one order with activities, never a note", async () => {
    const page = await timeline(hana, "contact", mei.id);
    assert.deepEqual(page.emails.map((email) => [email.subject, email.direction, email.correspondent.name]), [["Re: Liner sizes", "INBOUND", "Mei Tanaka"], ["Liner sizes", "INBOUND", "Mei Tanaka"]]);
    assert.deepEqual(page.data.map((activity) => activity.subject), ["Called Mei"]);
    assert.ok(!JSON.stringify(page).includes("Secret margin"));
    assert.deepEqual((await timeline(hana, "company", company.id)).emails.map((email) => email.subject), ["Re: Liner sizes", "Liner sizes"], "through its contact");
    assert.deepEqual((await timeline(hana, "lead", lead.id)).emails.map((email) => email.subject), ["Interested"]);
    // One entry a page: each comes once, newest first, whichever kind it is.
    const seen = [];
    let cursor = null;
    do {
      const step = await timeline(hana, "contact", mei.id, `&limit=1${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
      assert.equal(step.data.length + step.emails.length, 1);
      seen.push(...step.data.map((entry) => entry.subject), ...step.emails.map((entry) => entry.subject));
      cursor = step.nextCursor;
    } while (cursor);
    assert.deepEqual(seen, ["Re: Liner sizes", "Called Mei", "Liner sizes"]);
  });

  await t.test("AC-COM-008: a record someone sees does not open a conversation they may not", async () => {
    // Daniel sees Owen, so also the conversation linked to Owen; Hana sees it through the inbox but not Owen.
    assert.deepEqual((await timeline(daniel, "contact", owen.id)).emails.map((email) => email.subject), ["Print proof"]);
    assert.equal((await raw("GET", "/timeline", hana, { query: `?targetType=contact&targetId=${owen.id}` })).status, 404);
  });

  const search = async (as, q) => (await ok(raw("POST", "/search", as, { body: { q } }))).data.conversations;

  await t.test("search finds words in emails and notes, subjects and people, inside the scope", async () => {
    assert.deepEqual((await search(hana, "zeppelin")).map((hit) => hit.title), ["Hello", "Liner sizes"], "newest activity first");
    assert.deepEqual(await search(hana, "freezer forty"), [{ id: thread, title: "Liner sizes", detail: "Mei Tanaka" }], "all the words, in any order");
    assert.deepEqual((await search(hana, "margin")).map((hit) => hit.id), [thread], "notes are read by everyone who sees the conversation");
    assert.deepEqual((await search(hana, "tanaka")).map((hit) => hit.id), [thread]);
    assert.deepEqual(await search(daniel, "zeppelin"), []);
    assert.deepEqual((await search(daniel, "proof")).map((hit) => hit.title), ["Print proof"]);
    for (const odd of ["' or 1=1 --", '"unclosed', "!!! & | <->", "%%", "a:*"]) assert.ok(Array.isArray(await search(hana, odd)), odd);
    assert.deepEqual(await subjects(raw("GET", "/conversations", hana, { query: "?q=zeppelin&status=OPEN" })), ["Hello", "Liner sizes"]);
  });

  await t.test("the Emails tab, the timeline and search in Chromium", async () => {
    const web = await startWeb(new URL(base).port);
    cleanup.push(() => web.close());
    process.env.WEB_ORIGIN = web.origin;
    const browser = await chromium.launch();
    cleanup.push(() => browser.close());
    const errors = [];
    const open = async (width, path) => {
      const context = await browser.newContext({ viewport: { width, height: 900 }, locale: "en-GB", reducedMotion: "reduce" });
      await context.addCookies([{ name: "folio_access", value: hana.cookie.split("=")[1], url: web.origin, httpOnly: true, sameSite: "Lax" }]);
      const page = await context.newPage();
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(`${web.origin}/w/${ws.id}${path}`);
      return page;
    };
    const snap = (page, name) => (shots ? page.screenshot({ path: join(shots, `${name}.png`), fullPage: true }) : null);
    const page = await open(1440, `/contacts/${mei.id}`);
    const activities = page.getByRole("list", { name: "Activities, newest first" });
    await activities.getByRole("link", { name: "Re: Liner sizes" }).waitFor();
    assert.deepEqual((await activities.getByRole("listitem").allTextContents()).map((text) => /Email|Call/.exec(text)[0]), ["Email", "Call", "Email"]);
    await snap(page, "timeline-emails-1440");
    await page.getByRole("tab", { name: "Activity" }).focus();
    await page.keyboard.press("ArrowRight");
    const panel = page.getByRole("tabpanel", { name: "Emails" });
    await panel.getByRole("link", { name: /Liner sizes/ }).waitFor();
    await snap(page, "record-emails-1440");
    await panel.getByRole("button", { name: "New email" }).click();
    const dialog = page.getByRole("dialog", { name: "New email" });
    assert.equal(await dialog.getByLabel("To", { exact: true }).inputValue(), "mei@harborline.test");
    await dialog.getByLabel("Subject", { exact: true }).fill("Trade fair");
    await dialog.getByLabel("Message", { exact: true }).fill("Shall we meet?");
    await dialog.getByRole("button", { name: "Send" }).click();
    await page.getByRole("status").filter({ hasText: "Email queued" }).waitFor();
    await panel.getByRole("link", { name: /Trade fair/ }).waitFor();
    assert.deepEqual((await admin.query("select l.contact_id, l.origin from conversation_links l join conversations c on c.id = l.conversation_id where c.subject = 'Trade fair'")).rows, [{ contact_id: mei.id, origin: "MANUAL" }]);
    await panel.getByRole("link", { name: /^Mei Tanaka.*Liner sizes/ }).press("Enter");
    await page.getByRole("region", { name: "Liner sizes" }).getByRole("heading", { name: "Liner sizes" }).waitFor();

    await page.keyboard.press("Control+k");
    await page.getByRole("combobox", { name: /^Search leads/ }).fill("zeppelin");
    await page.getByRole("option", { name: /Hello/ }).click();
    await page.getByRole("region", { name: "Hello" }).getByRole("heading", { name: "Hello" }).waitFor();

    const phone = await open(390, `/deals/${lonely.id}`);
    await phone.getByRole("tab", { name: "Emails" }).click();
    await phone.getByText("Emails with this deal's contacts show here.").waitFor();
    assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await phone.route("**/conversations?*", (route) => route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { code: "UNAVAILABLE", message: "x", requestId: "req-rec-1" } }) }), { times: 1 });
    await phone.goto(`${web.origin}/w/${ws.id}/companies/${company.id}`);
    await phone.getByRole("tab", { name: "Emails" }).click();
    await phone.getByText("req-rec-1").waitFor();
    await phone.getByRole("button", { name: "Try again" }).click();
    await phone.getByText("Emails linked to this record show here.").waitFor();
    await snap(phone, "record-emails-390");
    assert.deepEqual(errors, []);
  });
});
