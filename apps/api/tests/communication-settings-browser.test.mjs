import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { Inject, Injectable, Module } from "@nestjs/common";
import { chromium } from "playwright";
import { ApiModule, createApp } from "../dist/app.js";
import { IntegrationsModule } from "../dist/integrations/module.js";
import { IntegrationProviders } from "../dist/integrations/registry.js";
import { startStack } from "./stack.mjs";
import { hasFocus } from "./ui-ready.mjs";
import { startWeb } from "./web-server.mjs";
import { freePort } from "./free-port.mjs";

const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });

// A mailbox provider that exists only in this test. The browser's visit to its consent page is answered by the test:
// the code names the mailbox, or no code means the member refused.
let nextCode = "sales";
const adapter = {
  authorizer: {
    pkce: true,
    authorizationUrl({ state, redirectUri }) {
      const url = new URL("https://auth.mail.test/authorize");
      url.search = new URLSearchParams({ state, redirect_uri: redirectUri }).toString();
      return url;
    },
    async exchange({ code }) {
      adapter.code = code;
      return { accessToken: `access-${code}`, refreshToken: `refresh-${code}`, scopes: ["mail.read"] };
    },
    async revoke() {},
    async account() {
      return { id: adapter.code, name: `Mailbox ${adapter.code}`, address: `${adapter.code}@lanternbay.test` };
    },
  },
};
class TestProvider {
  constructor(providers) {
    this.providers = providers;
  }
  onModuleInit() {
    this.providers.register(
      {
        code: "fakemail",
        name: "Fakemail",
        category: "MAILBOX",
        authKind: "OAUTH2",
        intake: "NONE",
        capabilities: [],
        allowedHosts: ["auth.mail.test"],
        scopes: ["mail.read"],
        appConfig: ["FAKEMAIL_APP_ID"],
        ceilingByCapability: {},
        verification: { notePath: "apps/api/tests/communication-settings-browser.test.mjs", verifiedOn: "2026-12-22" },
      },
      adapter,
    );
  }
}
Injectable()(TestProvider);
Inject(IntegrationProviders)(TestProvider, undefined, 0);
class TestRoot {}
Module({ imports: [ApiModule, IntegrationsModule], providers: [TestProvider] })(TestRoot);

// TC-COM-008 (settings part) AC-COM-020: Settings → Inboxes and My mailbox in Chromium, their empty, loaded, error and
// success states at 1440 and 390 px, keyboard only for the main paths.
test("TC-COM-008 Settings → Inboxes and My mailbox in Chromium", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_communication_ui_test");
  process.env.SECRET_KEYS = `1:${randomBytes(32).toString("base64")}`;
  process.env.SECRET_KEY_CURRENT = "1";
  process.env.FAKEMAIL_APP_ID = "fake-app";
  const app = await createApp(TestRoot);
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const owner = await user("Priya Nair");
  const rep = await user("Daniel Reyes");
  const ws = await workspace("Lantern Bay Supply", [{ user: owner, role: "OWNER" }, { user: rep, role: "REP" }]);
  await admin.query("insert into teams (workspace_id, name) values ($1, 'Northeast')", [ws.id]);

  const web = await startWeb(new URL(await app.getUrl()).port);
  cleanup.push(() => web.close());
  process.env.WEB_ORIGIN = web.origin;
  const browser = await chromium.launch();
  cleanup.push(() => browser.close());
  const errors = [];
  async function open(who, width = 1440) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: "en-GB", reducedMotion: "reduce" });
    await context.addCookies([{ name: "folio_access", value: who.cookie.split("=")[1], url: web.origin, httpOnly: true, sameSite: "Lax" }]);
    await context.route("https://auth.mail.test/**", (route) => {
      const asked = new URL(route.request().url());
      const back = new URL(asked.searchParams.get("redirect_uri"));
      const state = asked.searchParams.get("state");
      back.search = new URLSearchParams(nextCode ? { state, code: nextCode } : { state, error: "access_denied" }).toString();
      return route.fulfill({ status: 302, headers: { Location: back.toString() } });
    });
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    return page;
  }
  const snap = async (page, name) => {
    if (shots) await page.screenshot({ path: join(shots, `${name}.png`), fullPage: true });
  };
  const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  /** Tabs forward until `locator` has focus: proves it is reachable by keyboard. */
  const tabTo = async (page, locator, limit = 60) => {
    for (let i = 0; i < limit; i += 1) {
      await page.keyboard.press("Tab");
      if (await locator.evaluate((node) => node === document.activeElement)) return;
    }
    assert.fail("never reached by Tab");
  };
  const settings = `${web.origin}/w/${ws.id}/settings/inboxes`;
  const mailbox = `${web.origin}/w/${ws.id}/mailbox`;

  await t.test("empty states, then a refused and an approved shared mailbox", async () => {
    const page = await open(owner);
    await page.goto(settings);
    await page.getByRole("link", { name: "Inboxes" }).waitFor();
    assert.equal(await page.getByRole("link", { name: "Inboxes" }).getAttribute("aria-current"), "page");
    await page.getByRole("heading", { name: "No inboxes yet" }).waitFor();
    await page.getByRole("heading", { name: "No shared mailboxes" }).waitFor();
    await snap(page, "com-settings-empty-1440");
    // Refused at the provider: back here with a plain reason, which can be dismissed.
    nextCode = null;
    await page.getByRole("button", { name: "Connect shared mailbox with Fakemail" }).click();
    await page.waitForURL(`${settings}?error=OAUTH_DENIED`);
    const refused = page.getByRole("alert").filter({ hasText: "Not connected" });
    await refused.getByText("Access was not granted at the provider").waitFor();
    await refused.getByRole("button", { name: "Dismiss" }).click();
    await page.waitForURL(settings);
    // Approved: back here, told once, and the address is clean again.
    nextCode = "sales";
    await page.getByRole("button", { name: "Connect shared mailbox with Fakemail" }).click();
    await page.getByRole("status").filter({ hasText: "Mailbox connected." }).waitFor();
    await page.waitForURL(settings);
    const row = page.getByRole("table", { name: "Shared mailboxes" }).getByRole("row", { name: /sales@lanternbay\.test/ });
    await row.waitFor();
    const text = await row.textContent();
    for (const expected of ["Fakemail", "Active", "Waiting for the first sync", "Not in an inbox"]) assert.ok(text.includes(expected), expected);
    nextCode = "help";
    await page.getByRole("button", { name: "Connect shared mailbox with Fakemail" }).click();
    await page.getByRole("table", { name: "Shared mailboxes" }).getByRole("row", { name: /help@lanternbay\.test/ }).waitFor();
  });

  await t.test("keyboard only: create an inbox, choose its members and mailboxes", async () => {
    const page = await open(owner);
    await page.goto(settings);
    const create = page.getByRole("button", { name: "New inbox" });
    await create.waitFor();
    await tabTo(page, create);
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: "New inbox" });
    await dialog.waitFor();
    // An empty name is refused before anything is sent.
    await dialog.getByRole("button", { name: "Create inbox" }).press("Enter");
    await dialog.getByText("Enter a name.").waitFor();
    await dialog.getByLabel("Name").fill("Sales inbox");
    await dialog.getByRole("radio", { name: /Round robin/ }).focus();
    await page.keyboard.press("Space");
    assert.equal(await dialog.getByRole("radio", { name: /Round robin/ }).getAttribute("aria-checked"), "true");
    await snap(page, "com-inbox-dialog-1440");
    await dialog.getByRole("button", { name: "Create inbox" }).press("Enter");
    await page.getByRole("status").filter({ hasText: "Inbox “Sales inbox” created." }).waitFor();
    const row = page.getByRole("table", { name: "Inboxes" }).getByRole("row", { name: /Sales inbox/ });
    await row.waitFor();
    assert.ok((await row.textContent()).includes("Round robin"));

    // A second inbox with the same name: the server's answer lands on the field.
    await page.getByRole("button", { name: "New inbox" }).click();
    const again = page.getByRole("dialog", { name: "New inbox" });
    await again.getByLabel("Name").fill("sales INBOX");
    await again.getByRole("button", { name: "Create inbox" }).click();
    await again.getByText("Another inbox already has this name.").waitFor();
    // Escape with a typed name asks before throwing it away.
    await again.getByLabel("Name").press("Escape");
    await page.getByRole("alertdialog", { name: "Discard your changes?" }).getByRole("button", { name: "Discard changes" }).click();
    await again.waitFor({ state: "detached" });

    // Members, from the row's menu.
    const menu = row.getByRole("button", { name: "Actions for Sales inbox" });
    await menu.focus();
    await page.keyboard.press("Enter");
    let showMembers;
    const membersHeld = new Promise((resolve) => (showMembers = resolve));
    const holdMembers = (route) => membersHeld.then(() => route.continue().catch(() => {}));
    await page.route("**/memberships?*", holdMembers);
    await page.getByRole("menuitem", { name: "Choose members…" }).press("Enter");
    const members = page.getByRole("dialog", { name: "Members of Sales inbox" });
    await members.locator('[aria-busy="true"] table').waitFor();
    assert.equal(await members.getByText("Rows per page").count(), 0, "this list has no pages");
    await snap(page, "com-inbox-members-loading-1440");
    showMembers();
    await members.getByRole("checkbox", { name: /Daniel Reyes/ }).focus();
    await page.keyboard.press("Space");
    // The list is read again after each change. Someone fast makes the next change before the answer is there.
    const held = [];
    const hold = (route) => (route.request().method() === "GET" ? new Promise((resolve) => held.push(resolve)).then(() => route.continue().catch(() => {})) : route.continue());
    await page.route("**/inboxes", hold);
    await members.getByRole("button", { name: "Save members" }).press("Enter");
    await page.getByRole("status").filter({ hasText: "Sales inbox now has 1 member." }).waitFor();
    await page.unroute("**/memberships?*", holdMembers);
    assert.equal(await hasFocus(page.getByRole("button", { name: "Actions for Sales inbox", exact: true })), true, "focus returns to the menu button");

    // Mailboxes: one feeds this inbox; a mailbox feeding another inbox is shown but not offered.
    await menu.press("Enter");
    await page.getByRole("menuitem", { name: "Choose mailboxes…" }).press("Enter");
    const boxes = page.getByRole("dialog", { name: "Mailboxes for Sales inbox" });
    await boxes.getByRole("checkbox", { name: /sales@lanternbay\.test/ }).focus();
    await page.keyboard.press("Space");
    await boxes.getByRole("button", { name: "Save mailboxes" }).press("Enter");
    await page.getByRole("status").filter({ hasText: "Sales inbox is fed by 1 mailbox." }).waitFor({ timeout: 10_000 });
    assert.ok(held.length > 0, "the list was not asked again");
    await page.unroute("**/inboxes", hold);
    for (const go of held) go();
    await row.getByText("sales@lanternbay.test").waitFor();
    const fed = page.getByRole("table", { name: "Shared mailboxes" }).getByRole("row", { name: /sales@lanternbay\.test/ });
    await fed.getByText("Sales inbox").waitFor();

    await page.getByRole("button", { name: "New inbox" }).click();
    const support = page.getByRole("dialog", { name: "New inbox" });
    await support.getByLabel("Name").fill("Support desk");
    await support.getByRole("button", { name: "Create inbox" }).click();
    const supportRow = page.getByRole("table", { name: "Inboxes" }).getByRole("row", { name: /Support desk/ });
    await supportRow.getByRole("button", { name: "Actions for Support desk" }).click();
    await page.getByRole("menuitem", { name: "Choose mailboxes…" }).click();
    const supportBoxes = page.getByRole("dialog", { name: "Mailboxes for Support desk" });
    assert.equal(await supportBoxes.getByRole("checkbox", { name: /sales@lanternbay\.test/ }).isDisabled(), true);
    assert.ok((await supportBoxes.textContent()).includes("Feeds another inbox"));
    await supportBoxes.getByRole("button", { name: "Cancel" }).click();
    await snap(page, "com-settings-loaded-1440");
  });

  await t.test("edit, pause, resume, disconnect and delete", async () => {
    const page = await open(owner);
    await page.goto(settings);
    const row = page.getByRole("table", { name: "Inboxes" }).getByRole("row", { name: /Sales inbox/ });
    await row.getByRole("button", { name: "Actions for Sales inbox" }).click();
    await page.getByRole("menuitem", { name: "Edit…" }).click();
    const edit = page.getByRole("dialog", { name: "Edit Sales inbox" });
    await edit.getByRole("combobox", { name: "Team" }).click();
    await page.getByRole("option", { name: "Northeast" }).click();
    await edit.getByRole("button", { name: "Save inbox" }).click();
    await page.getByRole("status").filter({ hasText: "Inbox “Sales inbox” saved." }).waitFor();
    await row.getByText("Team Northeast").waitFor();

    const box = page.getByRole("table", { name: "Shared mailboxes" }).getByRole("row", { name: /help@lanternbay\.test/ });
    await box.getByRole("button", { name: "Actions for help@lanternbay.test" }).click();
    await page.getByRole("menuitem", { name: "Pause sync" }).click();
    await box.getByText("Paused").waitFor();
    await box.getByRole("button", { name: "Actions for help@lanternbay.test" }).click();
    await page.getByRole("menuitem", { name: "Resume sync" }).click();
    await box.getByText("Active").waitFor();
    await box.getByRole("button", { name: "Actions for help@lanternbay.test" }).click();
    await page.getByRole("menuitem", { name: "Disconnect…" }).click();
    const confirm = page.getByRole("alertdialog", { name: "Disconnect help@lanternbay.test?" });
    assert.ok((await confirm.textContent()).includes("stops reading and sending"));
    await confirm.getByRole("button", { name: "Disconnect" }).click();
    await page.getByRole("status").filter({ hasText: "help@lanternbay.test was disconnected" }).waitFor();
    await box.getByText("Disconnected").waitFor();
    assert.equal(await box.getByRole("button", { name: /Actions for/ }).count(), 0, "a disconnected mailbox offers nothing more");

    const support = page.getByRole("table", { name: "Inboxes" }).getByRole("row", { name: /Support desk/ });
    await support.getByRole("button", { name: "Actions for Support desk" }).click();
    await page.getByRole("menuitem", { name: "Delete…" }).click();
    await page.getByRole("alertdialog", { name: "Delete Support desk?" }).getByRole("button", { name: "Delete inbox" }).click();
    await page.getByRole("status").filter({ hasText: "Inbox “Support desk” deleted." }).waitFor();
    await support.waitFor({ state: "detached" });
  });

  await t.test("AC-COM-019: a failing sync says why and how far behind, at 1440 and 390 px; a later success clears it", async () => {
    const { rows: [sales] } = await admin.query("select id from channel_accounts where workspace_id = $1 and address = 'sales@lanternbay.test'", [ws.id]);
    await admin.query(
      `insert into channel_sync_states (workspace_id, channel_account_id, last_error_code, last_error_at, lag_seconds)
       values ($1, $2, 'PROVIDER_UNAVAILABLE', now(), 7300)`,
      [ws.id, sales.id],
    );
    for (const width of [1440, 390]) {
      const page = await open(owner, width);
      await page.goto(settings);
      const row = page.getByRole("table", { name: "Shared mailboxes" }).getByRole("row", { name: /sales@lanternbay\.test/ });
      await row.getByText("Sync failing").waitFor();
      if (width === 1440) await row.getByText("Provider unreachable · 2 h behind").waitFor();
      else assert.ok(await fits(page), "no sideways scrolling");
      await snap(page, `com-sync-failing-${width}`);
    }
    await admin.query("update channel_sync_states set last_error_code = null, last_error_at = null, lag_seconds = 0, last_success_at = now() where channel_account_id = $1", [sales.id]);
    const page = await open(owner);
    await page.goto(settings);
    const row = page.getByRole("table", { name: "Shared mailboxes" }).getByRole("row", { name: /sales@lanternbay\.test/ });
    await row.getByText(/^Last sync /).waitFor();
    assert.equal(await row.getByText("Sync failing").count(), 0);
    await row.getByText("Active").waitFor();
  });

  await t.test("390 px: both tables stack without sideways scrolling", async () => {
    const page = await open(owner, 390);
    await page.goto(settings);
    await page.getByRole("table", { name: "Inboxes" }).waitFor();
    await page.getByRole("table", { name: "Shared mailboxes" }).waitFor();
    assert.ok(await fits(page), "no sideways scrolling");
    await snap(page, "com-settings-390");
  });

  await t.test("a failed load shows the error with a retry; a Rep sees neither the tab nor the page", async () => {
    const page = await open(owner);
    await page.route("**/api/v1/workspaces/*/inboxes", (route) => route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { code: "UNAVAILABLE", message: "Service temporarily unavailable.", requestId: "req-com-1" } }) }));
    await page.goto(settings);
    await page.getByRole("button", { name: "Try again" }).waitFor();
    await page.unroute("**/api/v1/workspaces/*/inboxes");
    await page.getByRole("button", { name: "Try again" }).click();
    await page.getByRole("table", { name: "Inboxes" }).waitFor();

    const repPage = await open(rep);
    await repPage.goto(`${web.origin}/w/${ws.id}/settings`);
    await repPage.getByRole("navigation", { name: "Settings" }).waitFor();
    assert.equal(await repPage.getByRole("navigation", { name: "Settings" }).getByRole("link", { name: "Inboxes" }).count(), 0);
    await repPage.goto(settings);
    await repPage.getByText("Only owners and admins of this workspace manage inboxes and shared mailboxes.").waitFor();
  });

  await t.test("My mailbox: from the account menu, what is kept, connect and disconnect (1440 and 390 px)", async () => {
    const page = await open(rep);
    await page.goto(`${web.origin}/w/${ws.id}`);
    const account = page.getByRole("button", { name: "Account: Daniel Reyes" });
    await tabTo(page, account);
    await page.keyboard.press("Enter");
    await page.getByRole("menuitem", { name: "My mailbox" }).press("Enter");
    await page.waitForURL(mailbox);
    await page.getByRole("heading", { name: "What Folio keeps" }).waitFor();
    const kept = await page.getByRole("region", { name: "What Folio keeps" }).textContent();
    assert.ok(kept.includes("Any other email is never stored."));
    assert.ok(kept.includes("Owners and admins can see that your mailbox is connected"));
    await page.getByRole("heading", { name: "No mailbox connected" }).waitFor();
    await snap(page, "com-mailbox-empty-1440");
    nextCode = "daniel";
    const connect = page.getByRole("button", { name: "Connect my mailbox with Fakemail" });
    await tabTo(page, connect);
    await page.keyboard.press("Enter");
    await page.getByRole("status").filter({ hasText: "Mailbox connected." }).waitFor();
    await page.waitForURL(mailbox);
    const row = page.getByRole("table", { name: "Your mailboxes" }).getByRole("row", { name: /daniel@lanternbay\.test/ });
    await row.getByText("Active").waitFor();
    assert.equal(await page.getByRole("link", { name: "Inboxes" }).count(), 0);
    await snap(page, "com-mailbox-connected-1440");

    // The Owner sees it under Integrations, marked as personal, but not among the shared mailboxes.
    const ownerPage = await open(owner);
    await ownerPage.goto(`${web.origin}/w/${ws.id}/settings/integrations`);
    const listed = ownerPage.getByRole("table", { name: "Connections" }).getByRole("row", { name: /Mailbox daniel/ });
    await listed.getByText("Personal").waitFor();
    await ownerPage.goto(settings);
    await ownerPage.getByRole("table", { name: "Shared mailboxes" }).waitFor();
    assert.equal(await ownerPage.getByText("daniel@lanternbay.test").count(), 0);

    const narrow = await open(rep, 390);
    await narrow.goto(mailbox);
    await narrow.getByRole("table", { name: "Your mailboxes" }).waitFor();
    assert.ok(await fits(narrow), "no sideways scrolling");
    await snap(narrow, "com-mailbox-390");

    await row.getByRole("button", { name: "Actions for daniel@lanternbay.test" }).click();
    await page.getByRole("menuitem", { name: "Disconnect…" }).click();
    await page.getByRole("alertdialog", { name: "Disconnect daniel@lanternbay.test?" }).getByRole("button", { name: "Disconnect" }).click();
    await page.getByRole("status").filter({ hasText: "daniel@lanternbay.test was disconnected" }).waitFor();
    await row.getByText("Disconnected").waitFor();
    await page.getByRole("button", { name: "Connect my mailbox with Fakemail" }).waitFor();
  });

  await t.test("BR-COM-002: an Owner may add their own mailbox to an inbox, never a member's", async () => {
    const page = await open(owner);
    nextCode = "priya";
    await page.goto(mailbox);
    await page.getByRole("button", { name: "Connect my mailbox with Fakemail" }).click();
    await page.getByRole("status").filter({ hasText: "Mailbox connected." }).waitFor();
    await page.goto(settings);
    await page.getByRole("table", { name: "Shared mailboxes" }).waitFor();
    assert.equal(await page.getByRole("table", { name: "Shared mailboxes" }).getByText("priya@lanternbay.test").count(), 0, "not a shared mailbox");
    const row = page.getByRole("table", { name: "Inboxes" }).getByRole("row", { name: /Sales inbox/ });
    await row.getByRole("button", { name: "Actions for Sales inbox" }).click();
    await page.getByRole("menuitem", { name: "Choose mailboxes…" }).click();
    const boxes = page.getByRole("dialog", { name: "Mailboxes for Sales inbox" });
    await boxes.getByRole("checkbox", { name: /priya@lanternbay\.test/ }).waitFor();
    assert.ok((await boxes.textContent()).includes("Your own mailbox. The inbox's members will read all its email."));
    assert.equal(await boxes.getByText("daniel@lanternbay.test").count(), 0, "a member's own mailbox is never offered");
    await snap(page, "com-mailboxes-dialog-1440");
    await boxes.getByRole("button", { name: "Cancel" }).click();
  });

  await t.test("the audit log names each change in words", async () => {
    const page = await open(owner);
    await page.goto(`${web.origin}/w/${ws.id}/settings/audit`);
    for (const sentence of ["Connected a mailbox", "Created an inbox", "Added a member to an inbox", "Changed an inbox", "Deleted an inbox", "Disconnected a mailbox"]) {
      await page.getByText(sentence).first().waitFor();
    }
    assert.deepEqual(errors, []);
  });
});
