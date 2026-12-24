import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { client, startStack } from "./stack.mjs";
import { startWeb } from "./web-server.mjs";
import { chosenIn, optionsOf } from "./controls.mjs";
import { freePort } from "./free-port.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const widths = [320, 375, 768, 1024, 1440];
const xss = "<img src=x onerror=alert(1)>";
const template = [
  { name: "New", category: "OPEN", probability: 10 },
  { name: "Proposal", category: "OPEN", probability: 50 },
  { name: "Won", category: "WON", probability: 100 },
  { name: "Lost", category: "LOST", probability: 0 },
];

// TC-SAL-008 Browser: the deal list as the default Deals view with its empty state and the Board/List
// switch; the deal form with required markers and field errors (nothing sent until fixed); creating a deal with a
// primary contact; the detail with its history (CREATED, then AMOUNT_CHANGED after an edit); a stale edit refreshed;
// archive and the Archived filter (AC-SAL-019); a Rep who cannot see the deal (404 page); markup in titles shown as text
// on the list, detail and history (AC-SAL-039); and no sideways page scroll from 320 to 1440 px.
test("TC-SAL-008 deal list, form, detail and history in Chromium", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_deals_ui_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());

  const owner = await user("Sam Lee");
  const rep = await user("Rae Rep");
  const ws = await workspace("Northwind Studio", [{ user: owner, role: "OWNER" }, { user: rep, role: "REP" }]);
  const [ownerId] = ws.memberships;
  const created = await call("POST", "/api/v1/workspaces/{workspaceId}/pipelines", {
    path: `/api/v1/workspaces/${ws.id}/pipelines`,
    as: owner,
    body: { name: "New business", stages: template },
  });
  assert.equal(created.status, 201);
  const person = await call("POST", "/api/v1/workspaces/{workspaceId}/contacts", {
    path: `/api/v1/workspaces/${ws.id}/contacts`,
    as: owner,
    body: { firstName: "Priya", lastName: "Shah", email: `${randomUUID()}@example.test`, ownerMembershipId: ownerId },
  });
  assert.equal(person.status, 201);
  // Setup goes through the API with the test client's Origin; the browser's Origin is configured afterwards.
  const web = await startWeb(new URL(await app.getUrl()).port);
  cleanup.push(() => web.close());
  process.env.WEB_ORIGIN = web.origin;
  const deals = async () => Number((await admin.query("select count(*) from deals where workspace_id = $1", [ws.id])).rows[0].count);

  const browser = await chromium.launch();
  cleanup.push(() => browser.close());
  const dialogs = [];
  const errors = [];
  async function open(who) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "en-GB", reducedMotion: "reduce" });
    await context.addCookies([{ name: "folio_access", value: who.cookie.split("=")[1], url: web.origin, httpOnly: true, sameSite: "Lax" }]);
    const page = await context.newPage();
    page.on("dialog", (dialog) => {
      dialogs.push(dialog.message());
      void dialog.dismiss();
    });
    page.on("pageerror", (error) => errors.push(error.message));
    return page;
  }
  const snap = async (page, name) => {
    if (shots) await page.screenshot({ path: join(shots, `${name}.png`), fullPage: true });
  };
  async function noOverflow(page, label, shot) {
    for (const width of widths) {
      await page.setViewportSize({ width, height: 800 });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow <= 0, `${label} overflows by ${overflow}px at ${width}px`);
      if (shot && (width === 320 || width === 1440)) await snap(page, `${shot}-${width}`);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  }

  // The list is the default view; with no deal it says so and offers "New deal".
  const page = await open(owner);
  await page.goto(`${web.origin}/w/${ws.id}/deals`);
  await page.getByRole("heading", { name: "No deals yet" }).waitFor();
  const views = page.getByRole("navigation", { name: "Deal views" });
  assert.equal(await views.getByRole("link", { name: "List" }).getAttribute("aria-current"), "page");
  await noOverflow(page, "empty deal list", "deals-list-empty");

  // The form marks required fields and refuses empty and malformed input before sending anything.
  await page.getByRole("button", { name: "New deal" }).first().click();
  const form = page.getByRole("dialog", { name: "New deal" });
  await form.waitFor();
  await form.getByText("Fields marked * are required.").waitFor();
  assert.equal(await chosenIn(form.getByLabel("Stage")), "New · 10 %", "the first Open stage is preselected");
  assert.deepEqual(await optionsOf(page, form.getByLabel("Stage")), ["New · 10 %", "Proposal · 50 %"], "only Open stages");
  await form.getByRole("button", { name: "Create deal" }).click();
  await form.getByText("Enter a title.").waitFor();
  await form.getByText("Enter an amount.").waitFor();
  assert.equal(await form.getByLabel(/^Title/).getAttribute("aria-invalid"), "true");
  await form.getByLabel(/^Amount/).fill("1.234");
  await form.getByLabel(/^Title/).fill(xss);
  await form.getByLabel("Expected close date").fill("1999-12-31");
  await form.getByRole("button", { name: "Create deal" }).click();
  await form.getByText(/^Enter an amount from 0/).waitFor();
  await form.getByText("Choose 1 January 2000 or later.").waitFor();
  assert.equal(await deals(), 0, "nothing is sent while a field is invalid");
  await snap(page, "deal-form-errors-1440");
  await form.getByLabel(/^Amount/).fill("12500.5");
  await form.getByLabel("Expected close date").fill("2027-03-31");
  // A contact from the searchable picker becomes the primary one.
  await form.getByRole("button", { name: "Add a contact" }).click();
  await page.getByRole("combobox", { name: "Add a contact: search" }).fill("Shah");
  await page.getByRole("option", { name: /Priya Shah/ }).click();
  await form.getByRole("button", { name: "Primary" }).waitFor();
  await noOverflow(page, "deal form", "deal-form");
  await form.getByRole("button", { name: "Create deal" }).click();

  // The new deal's page: title as text, amount in the workspace currency, the primary contact.
  await page.waitForURL(new RegExp(`/w/${ws.id}/deals/[0-9a-f-]{36}$`));
  const dealId = page.url().split("/").at(-1);
  await page.getByRole("status").filter({ hasText: "Deal created." }).waitFor();
  await page.getByRole("heading", { level: 1, name: xss }).waitFor();
  assert.equal(await page.locator("img[src=x]").count(), 0, "markup is never rendered");
  await page.getByText("€12,500.50").first().waitFor();
  const contacts = page.getByRole("region", { name: "Contacts" });
  await contacts.getByRole("link", { name: "Priya Shah" }).waitFor();
  await contacts.getByText("Primary").waitFor();
  await noOverflow(page, "deal detail", "deal-detail");

  // History: one CREATED entry; an amount edit adds AMOUNT_CHANGED with both amounts.
  await page.getByRole("tab", { name: "History" }).click();
  await page.waitForURL(/tab=history/);
  const history = page.getByRole("tabpanel");
  await history.getByText("Created").waitFor();
  await history.getByText("New · 10 %").waitFor();
  await page.getByRole("tab", { name: "Overview" }).click();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const edit = page.getByRole("dialog", { name: "Edit deal" });
  await edit.getByLabel(/^Amount/).fill("15000");
  await edit.getByRole("button", { name: "Save changes" }).click();
  await edit.waitFor({ state: "detached" });
  await page.getByRole("status").filter({ hasText: "Deal saved." }).waitFor();
  await page.getByRole("tab", { name: "History" }).click();
  await history.getByText("Amount changed").waitFor();
  await history.getByText("€12,500.50 → €15,000.00").waitFor();
  assert.equal(await history.getByRole("listitem").count(), 2);
  await snap(page, "deal-history-1440");
  assert.deepEqual(
    (await admin.query("select kind from deal_history where deal_id = $1 order by sequence", [dealId])).rows.map((r) => r.kind),
    ["CREATED", "AMOUNT_CHANGED"],
  );

  // Someone else changed the deal: the edit is refused, nothing is saved, and the latest version is shown.
  await page.getByRole("tab", { name: "Overview" }).click();
  await admin.query("update deals set version = version + 1, title = 'Changed elsewhere' where id = $1", [dealId]);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await edit.getByLabel(/^Title/).fill("My rename");
  await edit.getByRole("button", { name: "Save changes" }).click();
  await edit.getByText("Someone else changed this deal. Your changes were not saved. The latest version is shown.").waitFor();
  assert.equal((await admin.query("select title from deals where id = $1", [dealId])).rows[0].title, "Changed elsewhere");
  await page.waitForFunction(() => document.querySelector("#deal-title")?.value === "Changed elsewhere");
  await snap(page, "deal-edit-conflict-1440");
  await edit.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("heading", { level: 1, name: "Changed elsewhere" }).waitFor();
  await admin.query("update deals set title = $2 where id = $1", [dealId, xss]);
  await page.reload();
  await page.getByRole("heading", { level: 1, name: xss }).waitFor();

  // The list shows the deal with its title as text, then the Board view is one link away.
  await page.getByRole("link", { name: "Deals", exact: true }).first().click();
  const table = page.getByRole("region", { name: "Deals" });
  await table.getByRole("link", { name: xss }).waitFor();
  await table.getByText("€15,000.00").waitFor();
  await page.getByText("Showing 1–1 of 1").waitFor();
  await noOverflow(page, "deal list", "deals-list");
  await page.getByRole("navigation", { name: "Deal views" }).getByRole("link", { name: "Board" }).click();
  await page.waitForURL(/view=board/);
  await page.getByRole("region", { name: "New business board" }).waitFor();

  // AC-SAL-019: archiving takes the deal out of the default list; the Archived filter shows it.
  await page.goto(`${web.origin}/w/${ws.id}/deals/${dealId}`);
  await page.getByRole("button", { name: `More actions for ${xss}` }).click();
  await page.getByRole("menuitem", { name: "Archive…" }).click();
  await page.getByRole("button", { name: "Archive deal" }).click();
  await page.getByRole("status").filter({ hasText: "Deal archived." }).waitFor();
  await page.getByText("This deal is archived.").waitFor();
  await page.goto(`${web.origin}/w/${ws.id}/deals`);
  await page.getByRole("heading", { name: "No deals yet" }).waitFor();
  await page.getByRole("button", { name: "Archived", exact: true }).click();
  await page.getByRole("region", { name: "Deals" }).getByRole("link", { name: xss }).waitFor();

  // A Rep can create deals but cannot see the Owner's: the list is empty and the deal's page says it is not found.
  const repPage = await open(rep);
  await repPage.goto(`${web.origin}/w/${ws.id}/deals`);
  await repPage.getByRole("heading", { name: "No deals yet" }).waitFor();
  assert.ok((await repPage.getByRole("button", { name: "New deal" }).count()) > 0, "Reps create deals they own");
  await repPage.goto(`${web.origin}/w/${ws.id}/deals/${dealId}`);
  await repPage.getByRole("heading", { name: "Deal not found" }).waitFor();
  await noOverflow(repPage, "deal not found", "deal-not-found");

  assert.deepEqual(dialogs, []);
  assert.deepEqual(errors, []);
});
