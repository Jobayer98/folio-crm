import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { MailboxSync } from "../dist/communication/sync.js";
import { EventConsumer } from "../dist/platform/public.js";
import { choose } from "./combobox.mjs";
import { onOption } from "./controls.mjs";
import { FAKEMAIL_SECRET, fakeMailbox } from "./fake-mailbox.mjs";
import { client, startStack } from "./stack.mjs";
import { hasFocus } from "./ui-ready.mjs";
import { startWeb } from "./web-server.mjs";
import { freePort } from "./free-port.mjs";

const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });

const W = "/api/v1/workspaces/{workspaceId}";
const T = {
  connect: `${W}/channel-accounts/connect`,
  accounts: `${W}/channel-accounts`,
  inboxes: `${W}/inboxes`,
  members: `${W}/inboxes/{inboxId}/members`,
  channels: `${W}/inboxes/{inboxId}/channels`,
  contacts: `${W}/contacts`,
  companies: `${W}/companies`,
};
const unavailable = (requestId) => ({
  status: 503,
  contentType: "application/json",
  body: JSON.stringify({ error: { code: "UNAVAILABLE", message: "Service temporarily unavailable.", requestId } }),
});

// TC-COM-008 (inbox part) AC-COM-021: the inbox, thread, notes and unmatched list in Chromium. Loading, empty, error and
// success states at 1440 and 390 px, keyboard only for the main paths. Sending and its failed state come with replies.
test("TC-COM-008 the inbox in Chromium", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_communication_inbox_ui_test");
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
  const consumer = app.get(EventConsumer);
  const sync = app.get(MailboxSync);

  const owner = await user("Priya Nair");
  const hana = await user("Hana Kobayashi");
  const tomas = await user("Tomás Lindqvist");
  const daniel = await user("Daniel Reyes");
  const ws = await workspace("Lantern Bay Supply", [
    { user: owner, role: "OWNER" },
    { user: hana, role: "REP" },
    { user: tomas, role: "REP" },
    { user: daniel, role: "REP" },
  ]);
  const [, hanaId, tomasId] = ws.memberships;
  const path = (template, values = {}) => Object.entries({ workspaceId: ws.id, ...values }).reduce((p, [k, v]) => p.replace(`{${k}}`, v), template);
  const ok = (res, status = 200) => {
    assert.equal(res.status, status, JSON.stringify(res.body));
    return res.body?.data;
  };
  const drain = async () => {
    for (const [type, handler] of [
      ["platform.inbound-received", "platform.inbound-process"],
      ["communication.conversation-assigned", "notifications.conversation-assigned"],
      ["communication.message-received", "notifications.conversation-reply"],
    ]) {
      const { rows } = await admin.query(
        `select id, workspace_id from outbox_events o where type = $1
           and not exists (select 1 from processed_events p where p.event_id = o.id and p.handler = $2) order by occurred_at, id`,
        [type, handler],
      );
      for (const row of rows) await consumer.consume({ eventId: row.id, handler, workspaceId: row.workspace_id });
    }
  };
  /** Puts messages in a mailbox and runs what the worker would; a run reads a bounded batch, so it runs until done. */
  const receive = async (account, ...messages) => {
    fake.box(account.address).push(...messages);
    const stored = async () => (await admin.query("select count(*)::int as n from messages where channel_account_id = $1", [account.id])).rows[0].n;
    const target = (await stored()) + messages.length;
    for (let run = 0; run < 10 && (await stored()) < target; run += 1) {
      await sync.sync({ workspaceId: ws.id, accountId: account.id });
      await drain();
    }
    assert.equal(await stored(), target, "every message is stored");
  };

  // The shared mailbox feeds "Sales inbox", which Hana and Tomás answer; Daniel is outside it. Hana owns the records
  // the mail matches, so she sees them by name; Daniel owns Owen, so he sees Owen's conversation through its link.
  const started = ok(await call("POST", T.connect, { path: path(T.connect), as: owner, body: { provider: "fakemail", kind: "SHARED" } }));
  const state = new URL(started.authorizationUrl).searchParams.get("state");
  await fetch(`${base}/api/v1/oauth/fakemail/callback?${new URLSearchParams({ state, code: "sales" })}`, { redirect: "manual", headers: { Cookie: owner.cookie } });
  const shared = ok(await call("GET", T.accounts, { path: path(T.accounts), as: owner })).find((entry) => entry.address === "sales@lanternbay.test");
  const inbox = ok(await call("POST", T.inboxes, { path: path(T.inboxes), as: owner, body: { name: "Sales inbox", assignmentStrategy: "UNASSIGNED" } }), 201);
  const fed = ok(await call("PUT", T.channels, { path: path(T.channels, { inboxId: inbox.id }), as: owner, body: { expectedVersion: inbox.version, channelAccountIds: [shared.id] } }));
  ok(await call("PUT", T.members, { path: path(T.members, { inboxId: inbox.id }), as: owner, body: { expectedVersion: fed.version, membershipIds: [hanaId, tomasId] } }));
  ok(await call("POST", T.contacts, { path: path(T.contacts), as: hana, body: { firstName: "Mei", lastName: "Tanaka", email: "mei.tanaka@harborline.test" } }), 201);
  ok(await call("POST", T.companies, { path: path(T.companies), as: hana, body: { name: "Harborline Freight", domain: "harborline.test" } }), 201);
  ok(await call("POST", T.companies, { path: path(T.companies), as: hana, body: { name: "Café Norte", domain: "cafe-norte.test" } }), 201);
  ok(await call("POST", T.contacts, { path: path(T.contacts), as: daniel, body: { firstName: "Owen", lastName: "Pritchard", email: "owen@summit.test" } }), 201);

  const web = await startWeb(new URL(base).port);
  cleanup.push(() => web.close());
  process.env.WEB_ORIGIN = web.origin;
  const browser = await chromium.launch();
  cleanup.push(() => browser.close());
  const errors = [];
  async function open(who, width = 1440) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: "en-GB", reducedMotion: "reduce" });
    await context.addCookies([{ name: "folio_access", value: who.cookie.split("=")[1], url: web.origin, httpOnly: true, sameSite: "Lax" }]);
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    return page;
  }
  const snap = async (page, name) => {
    if (shots) await page.screenshot({ path: join(shots, `${name}.png`), fullPage: true });
  };
  const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  const focused = (locator) => locator.evaluate((node) => node === document.activeElement);
  /** Tabs forward until `locator` has focus: proves it is reachable by keyboard. */
  const tabTo = async (page, locator, limit = 80) => {
    for (let i = 0; i < limit; i += 1) {
      await page.keyboard.press("Tab");
      if (await focused(locator)) return;
    }
    assert.fail("never reached by Tab");
  };
  /** Chooses in a select by keyboard alone: opens it, goes to the first option and down to the one wanted, then Enter. */
  const pick = async (page, trigger, option) => {
    await trigger.focus();
    await page.keyboard.press("Enter");
    const listbox = page.getByRole("listbox");
    await listbox.waitFor();
    // A key pressed before the list has the focus is lost.
    await onOption(page);
    const options = await listbox.getByRole("option").allTextContents();
    const wanted = options.findIndex((text) => option.test(text));
    assert.notEqual(wanted, -1, `no option ${option}`);
    // Each key waits for the last one to have moved, or an option is skipped.
    await page.keyboard.press("Home");
    await onOption(page, options[0]);
    for (const text of options.slice(1, wanted + 1)) {
      await page.keyboard.press("ArrowDown");
      await onOption(page, text);
    }
    await page.keyboard.press("Enter");
    await listbox.waitFor({ state: "detached" });
  };
  /** Polls until `check` holds: for lists that settle after a debounced search. */
  const until = async (check, message) => {
    for (let i = 0; i < 100; i += 1) {
      if (await check()) return;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.fail(message);
  };
  const toast = (page, text) => page.getByRole("status").filter({ hasText: text }).waitFor();
  const inboxUrl = `${web.origin}/w/${ws.id}/inbox`;
  const list = (page) => page.getByRole("region", { name: "Conversations" });
  const pane = (page, subject) => page.getByRole("region", { name: subject });

  await t.test("loading, then empty: a member outside every inbox sees nothing waiting", async () => {
    const page = await open(daniel);
    let release;
    const held = new Promise((resolve) => {
      release = resolve;
    });
    await page.route("**/api/v1/workspaces/*/conversations?*", async (route) => {
      await held;
      await route.continue();
    });
    await page.goto(inboxUrl);
    const busy = list(page).locator("[aria-busy=true]");
    await busy.waitFor();
    await busy.getByRole("status").filter({ hasText: "Loading conversations" }).waitFor({ state: "attached" });
    await snap(page, "inbox-loading-1440");
    release();
    await page.getByRole("heading", { name: "Nothing waiting for you" }).waitFor();
    assert.equal(await busy.count(), 0);
    await page.getByRole("heading", { name: "Choose a conversation" }).waitFor();
    const nav = page.getByRole("navigation", { name: "Workspace" });
    assert.equal(await nav.getByRole("link", { name: "Inbox" }).getAttribute("aria-current"), "page", "the sidebar marks the inbox");
    await pick(page, page.getByRole("combobox", { name: "View" }), /^All open/);
    await page.getByRole("heading", { name: "No open conversations" }).waitFor();
    assert.match(page.url(), /view=open/, "the view is in the address");
    await snap(page, "inbox-empty-1440");
  });

  const liner = fake.mail({
    from: { address: "mei.tanaka@harborline.test", name: "Mei Tanaka" },
    to: [{ address: shared.address }],
    subject: "Liner sizes for January",
    text: "Hi Hana,\n\nAhead of the January run, could you confirm the liner sizes we agreed for the pilot? We're planning 40 cm and 60 cm.",
    threadId: "t-liner",
  });
  const wholesale = fake.mail({
    from: { address: "orders@cafe-norte.test" },
    to: [{ address: shared.address }],
    subject: "Wholesale price list?",
    text: "Hello, we run three cafés in Monterrey and would like your wholesale price list.",
  });
  const proof = fake.mail({ from: { address: "owen@summit.test", name: "Owen Pritchard" }, to: [{ address: shared.address }], subject: "Re: Custom print proof", text: "The second proof looks right." });

  await t.test("an error with Try again, then the views and counts, keyboard only", async () => {
    await receive(shared, liner, wholesale, proof);
    const page = await open(hana);
    await page.route("**/api/v1/workspaces/*/conversations?*", (route) => route.fulfill(unavailable("req-inbox-1")), { times: 1 });
    await page.goto(inboxUrl);
    const failure = list(page).getByRole("alert");
    await failure.waitFor();
    assert.ok((await failure.textContent()).includes("req-inbox-1"), "the reference is shown");
    await snap(page, "inbox-error-1440");
    await failure.getByRole("button", { name: "Try again" }).click();
    await page.getByRole("heading", { name: "Nothing waiting for you" }).waitFor();
    const view = page.getByRole("combobox", { name: "View" });
    assert.match(await view.textContent(), /Mine \(0\)/);
    await tabTo(page, view);
    await pick(page, view, /^Unassigned \(3\)/);
    const items = list(page).getByRole("list", { name: "Unassigned conversations" }).getByRole("link");
    await items.first().waitFor();
    assert.equal(await items.count(), 3);
    const unknown = items.filter({ hasText: "orders@cafe-norte.test" });
    assert.ok((await unknown.textContent()).includes("Unmatched"), "an unknown sender is marked");
    const known = items.filter({ hasText: "Mei Tanaka" });
    assert.ok((await known.textContent()).includes("Liner sizes for January"));
    // Search narrows the list after typing settles; no match offers to clear it.
    await page.getByRole("searchbox", { name: "Search conversations" }).fill("zzz-nothing");
    await page.getByRole("heading", { name: "No conversations match" }).waitFor();
    await page.getByRole("button", { name: "Clear search" }).click();
    await page.getByRole("searchbox", { name: "Search conversations" }).fill("liner");
    await until(() => page.url().includes("q=liner"), "the search is in the address");
    await until(async () => (await items.count()) === 1, "the search narrows the list to one");
    await tabTo(page, items.first());
    await page.keyboard.press("Enter");
    await pane(page, "Liner sizes for January").getByRole("heading", { name: "Liner sizes for January" }).waitFor();
    assert.match(page.url(), /conversation=/);
    assert.equal(await items.first().getAttribute("aria-current"), "true");
    assert.ok(await fits(page));
    await snap(page, "inbox-thread-1440");
  });

  await t.test("assign, status and an internal note, keyboard only; a conflict keeps the latest", async () => {
    const page = await open(hana);
    await page.goto(`${inboxUrl}?view=unassigned`);
    await list(page).getByRole("link", { name: /Liner sizes for January/ }).click();
    const thread = pane(page, "Liner sizes for January");
    await thread.getByRole("heading", { name: "Liner sizes for January" }).waitFor();
    const message = thread.getByRole("article", { name: "Email from Mei Tanaka" });
    assert.ok((await message.textContent()).includes("40 cm and 60 cm"));
    const linked = thread.getByRole("region", { name: "Linked records" });
    await linked.getByRole("link", { name: "Mei Tanaka" }).waitFor();
    await linked.getByRole("button", { name: "Link Harborline Freight" }).waitFor();

    await pick(page, thread.getByRole("combobox", { name: "Assigned to" }), /^Hana Kobayashi/);
    await toast(page, "Assigned to Hana Kobayashi");
    await until(async () => /Unassigned \(2\)/.test(await page.getByRole("combobox", { name: "View" }).textContent()), "the counts follow");
    await thread.getByText("Hana Kobayashi took it").waitFor();
    await pick(page, thread.getByRole("combobox", { name: "Status" }), /^Pending/);
    await toast(page, "Marked pending");
    await thread.getByRole("heading", { name: "Liner sizes for January" }).locator("..").getByText("Pending").waitFor();

    // An empty note is refused in place, then a note is added and marked as never sent.
    await thread.getByRole("button", { name: "Internal note" }).press("Enter");
    const add = thread.getByRole("button", { name: "Add note" });
    await tabTo(page, add);
    await page.keyboard.press("Enter");
    await thread.getByText("Write the note.").waitFor();
    assert.equal(await hasFocus(thread.getByLabel("Internal note", { exact: true })), true, "focus goes to the note");
    await page.keyboard.type("Check the 60 cm stock with the warehouse before we commit.");
    await add.press("Enter");
    await toast(page, "Note added");
    const note = thread.getByRole("article", { name: "Internal note by Hana Kobayashi" });
    await note.waitFor();
    assert.ok((await note.textContent()).includes("Internal note, never sent"));
    assert.equal(await thread.getByLabel("Internal note", { exact: true }).inputValue(), "", "the composer empties");
    await snap(page, "inbox-note-1440");

    // Someone else changes it meanwhile: the change is refused and the latest version is shown.
    await admin.query("update conversations set version = version + 1 where subject = 'Liner sizes for January'");
    await pick(page, thread.getByRole("combobox", { name: "Status" }), /^Closed/);
    await thread.getByText("Someone else changed this conversation. The latest version is shown; try again.").waitFor();
    await pick(page, thread.getByRole("combobox", { name: "Status" }), /^Closed/);
    await toast(page, "Marked closed");
  });

  await t.test("unmatched: create a lead from the sender, link, suggestions and unlink", async () => {
    const page = await open(hana);
    await page.goto(`${inboxUrl}?view=unmatched`);
    await list(page).getByRole("link", { name: /Wholesale price list/ }).click();
    const thread = pane(page, "Wholesale price list?");
    await thread.getByRole("heading", { name: "Unknown sender" }).waitFor();
    await snap(page, "inbox-unmatched-1440");
    await thread.getByRole("button", { name: "Create lead" }).click();
    const dialog = page.getByRole("dialog", { name: "New lead" });
    await dialog.waitFor();
    assert.equal(await dialog.getByLabel("Email", { exact: true }).inputValue(), "orders@cafe-norte.test", "the sender's address is filled in");
    await dialog.getByRole("button", { name: "Create lead" }).click();
    await dialog.getByText("Enter a last name.").waitFor();
    await dialog.getByLabel(/^Last name/).fill("Norte");
    await dialog.getByRole("button", { name: "Create lead" }).click();
    await dialog.waitFor({ state: "detached" });
    await toast(page, "Lead created and linked");
    const linked = thread.getByRole("region", { name: "Linked records" });
    await linked.getByRole("link", { name: /Norte/ }).waitFor();
    await thread.getByRole("heading", { name: "Unknown sender" }).waitFor({ state: "detached" });
    assert.equal(await admin.query("select count(*)::int as n from leads where email = 'orders@cafe-norte.test'").then((r) => r.rows[0].n), 1);

    // Unlinked, the lead with the sender's address is offered again, with what linking it means.
    await linked.getByRole("button", { name: /^Unlink .*Norte/ }).click();
    await toast(page, /^Unlinked .*Norte/);
    await linked.getByRole("heading", { name: "Same email address" }).waitFor();
    await linked.getByText("Everyone who can see the record will be able to read this conversation.").waitFor();
    await snap(page, "inbox-suggested-person-1440");
    await page.setViewportSize({ width: 390, height: 844 });
    await linked.getByRole("heading", { name: "Same email address" }).scrollIntoViewIfNeeded();
    assert.ok(await fits(page), "no sideways scrolling at 390 px");
    await snap(page, "inbox-suggested-person-390");
    await page.setViewportSize({ width: 1440, height: 900 });
    await linked.getByRole("listitem").filter({ hasText: "Lead" }).getByRole("button", { name: /^Link .*Norte/ }).click();
    await linked.getByRole("heading", { name: "Same email address" }).waitFor({ state: "detached" });
    await linked.getByRole("button", { name: /^Unlink .*Norte/ }).waitFor();

    // The suggested company, by its domain.
    await linked.getByRole("button", { name: "Link Café Norte" }).click();
    await toast(page, "Linked Café Norte");
    await linked.getByRole("link", { name: "Café Norte" }).waitFor();

    // Link a contact by searching for it, then unlink it.
    await linked.getByRole("button", { name: "Link", exact: true }).click();
    const link = page.getByRole("dialog", { name: "Link to a record" });
    await link.getByRole("button", { name: "Link", exact: true }).click();
    await link.getByText("Choose a contact.").waitFor();
    await choose(page, link, "Contact", "Mei", /Mei Tanaka/);
    await link.getByRole("button", { name: "Link", exact: true }).click();
    await link.waitFor({ state: "detached" });
    await toast(page, "Linked Mei Tanaka");
    await linked.getByRole("button", { name: "Unlink Mei Tanaka" }).click();
    await toast(page, "Unlinked Mei Tanaka");
    await linked.getByRole("link", { name: "Mei Tanaka" }).waitFor({ state: "detached" });
  });

  await t.test("someone who sees it only through a linked record reads it but cannot work it", async () => {
    const page = await open(daniel);
    await page.goto(`${inboxUrl}?view=open`);
    await list(page).getByRole("link", { name: /Custom print proof/ }).click();
    const thread = pane(page, "Re: Custom print proof");
    await thread.getByText("Only members of its inbox can assign it or change its status.").waitFor();
    assert.equal(await thread.getByRole("combobox", { name: "Assigned to" }).count(), 0);
    await thread.getByLabel("Internal note", { exact: true }).fill("I know Owen, I'll call him.");
    await thread.getByRole("button", { name: "Add note" }).click();
    await toast(page, "Note added");
  });

  await t.test("a long thread shows its latest 50 messages, then earlier ones on request", async () => {
    const replies = Array.from({ length: 52 }, (_, place) =>
      fake.mail({
        from: { address: "mei.tanaka@harborline.test", name: "Mei Tanaka" },
        to: [{ address: shared.address }],
        subject: "Pallet schedule",
        text: `Update ${place + 1}`,
        threadId: "t-pallets",
      }),
    );
    await receive(shared, ...replies);
    const page = await open(tomas);
    await page.goto(`${inboxUrl}?view=open&q=pallet`);
    await list(page).getByRole("link", { name: /Pallet schedule/ }).click();
    const thread = pane(page, "Pallet schedule");
    const messages = thread.getByRole("list", { name: "Messages and notes" }).getByRole("article");
    await messages.first().waitFor();
    assert.equal(await messages.count(), 50);
    await thread.getByRole("button", { name: "Show earlier messages" }).click();
    await thread.getByText("Update 1", { exact: true }).waitFor();
    assert.equal(await messages.count(), 52);
    await thread.getByRole("button", { name: "Show earlier messages" }).waitFor({ state: "detached" });
  });

  await t.test("390 px: the list, then the conversation, then back to the same row", async () => {
    const page = await open(hana, 390);
    await page.goto(`${inboxUrl}?view=closed`);
    const row = list(page).getByRole("link", { name: /Liner sizes for January/ });
    await row.waitFor();
    assert.ok(await fits(page), "no sideways scrolling");
    await snap(page, "inbox-list-390");
    await row.focus();
    await page.keyboard.press("Enter");
    const thread = pane(page, "Liner sizes for January");
    await thread.getByRole("heading", { name: "Liner sizes for January" }).waitFor();
    assert.equal(await list(page).isVisible(), false, "the list makes way");
    assert.equal(await hasFocus(page.locator('[aria-label="Liner sizes for January"]')), true, "focus moves to the conversation");
    assert.ok(await fits(page));
    await snap(page, "inbox-thread-390");
    const back = thread.getByRole("link", { name: "All conversations" });
    await tabTo(page, back, 5);
    await page.keyboard.press("Enter");
    await row.waitFor();
    assert.equal(await hasFocus(row), true, "focus returns to the conversation that was open");
  });

  await t.test("a conversation that is gone says so", async () => {
    const page = await open(hana);
    await page.goto(`${inboxUrl}?conversation=00000000-0000-4000-8000-000000000000`);
    await page.getByText("This conversation isn't available. It may have been removed, or you can no longer see it.").waitFor();
  });

  assert.deepEqual(errors, []);
});
