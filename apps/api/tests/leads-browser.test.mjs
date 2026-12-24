import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { choose } from "./combobox.mjs";
import { startStack } from "./stack.mjs";
import { startWeb } from "./web-server.mjs";
import { pick } from "./controls.mjs";
import { freePort } from "./free-port.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const widths = [320, 375, 768, 1024, 1440];
const xss = "<img src=x onerror=alert(1)>";

// TC-LEA-008 Browser: leads list, detail, form, status control, assign, disqualify and archive in Chromium
// at 320–1440 px. Happy paths and the failure states: the empty form (AC-LEA-002), field errors on leaving a field,
// a stale status change, the disqualification reason's bounds (AC-LEA-009), final leads read-only (AC-LEA-013),
// no self-claim offered (AC-LEA-011), a Rep without assign or archive (AC-LEA-012), a hidden lead, markup as text
// (AC-LEA-031), filters in the URL, and no sideways scroll.
test("TC-LEA-008 leads list, detail and dialogs in Chromium", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_leads_ui_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const web = await startWeb(new URL(await app.getUrl()).port);
  cleanup.push(() => web.close());
  process.env.WEB_ORIGIN = web.origin;

  const owner = await user("Sam Lee");
  const rep = await user("Rae Rep");
  const ws = await workspace("Northwind Studio", [{ user: owner, role: "OWNER" }, { user: rep, role: "REP" }]);
  const [ownerId, repId] = ws.memberships;
  await admin.query("update workspaces set default_phone_region = 'GB' where id = $1", [ws.id]);
  const base = `${web.origin}/w/${ws.id}/leads`;

  const browser = await chromium.launch();
  cleanup.push(() => browser.close());
  const dialogs = [];
  const errors = [];
  async function open(person) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "en-GB", reducedMotion: "reduce" });
    await context.addCookies([{ name: "folio_access", value: person.cookie.split("=")[1], url: web.origin, httpOnly: true, sameSite: "Lax" }]);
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

  // Empty states; Leads is in the navigation; a Rep has no owner filter.
  const repPage = await open(rep);
  await repPage.goto(`${web.origin}/w/${ws.id}`);
  await repPage.getByRole("link", { name: "Leads" }).click();
  await repPage.getByRole("heading", { name: "No leads yet" }).waitFor();
  assert.equal(await repPage.getByRole("button", { name: "Owner", exact: true }).count(), 0);
  await repPage.getByRole("button", { name: "Archived" }).click();
  await repPage.getByRole("heading", { name: "No archived leads" }).waitFor();
  assert.match(repPage.url(), /archived=true/);

  // Capture: the empty form, field errors on leaving a field, then success with a phone only.
  const page = await open(owner);
  await page.goto(base);
  await page.getByRole("button", { name: "New lead" }).first().click();
  const form = page.getByRole("dialog", { name: "New lead" });
  // D62: Last name * and the "Email or phone" group *; company name is optional (B2C).
  await form.getByText("Fields marked * are required.").waitFor();
  await form.getByRole("group", { name: "Email or phone" }).waitFor();
  await form.getByText("Optional. Free text, not linked to a company record.").waitFor();
  const lastLabel = await page.evaluate(() => getComputedStyle(document.querySelector('label[for="lead-last-name"]'), "::after").content);
  assert.match(lastLabel, /\*/);
  await form.getByRole("button", { name: "Create lead" }).click();
  await form.getByText("Enter a last name.").waitFor();
  await form.getByLabel("Last name").fill("Price");
  await form.getByLabel("Company name").fill("Brightside Bakery");
  await form.getByRole("button", { name: "Create lead" }).click();
  await form.getByText("Enter an email address or a phone number.").waitFor();
  assert.equal(await admin.query("select count(*) from leads").then((r) => Number(r.rows[0].count)), 0, "nothing saved");
  await form.getByLabel("Email").fill("not-an-email");
  await form.getByLabel("Company name").focus();
  await form.getByText("Enter a valid email address.").waitFor();
  await form.getByLabel("Email").fill("");
  await form.getByLabel("Phone", { exact: true }).fill("12345");
  await form.getByLabel("Company name").focus();
  await form.getByText("This doesn't look like a valid phone number for the chosen country.").waitFor();
  await form.getByLabel("Phone", { exact: true }).fill("07911 123456");
  await pick(page, form.getByLabel("Source"), "Phone");
  await snap(page, "lead-form-1440");
  await form.getByRole("button", { name: "Create lead" }).click();
  await page.getByText("Lead created.").waitFor();
  assert.equal(await page.getByRole("heading", { level: 1 }).textContent(), "Price", "display name is the name (BR-LEA-020)");
  await page.getByText("Source: Phone").waitFor();

  // The status control offers only the allowed next steps; a step back is labelled as a correction.
  const status = page.getByRole("region", { name: "Status" });
  assert.deepEqual(await status.getByRole("button").allTextContents(), ["Contacted", "Qualified", "Disqualify…"]);
  await status.getByRole("button", { name: "Contacted" }).click();
  await page.getByText("Status changed to Contacted.").waitFor();
  await status.getByRole("button", { name: "Back to New (correction)" }).waitFor();
  assert.deepEqual(await status.getByRole("button").allTextContents(), ["Back to New (correction)", "Qualified", "Disqualify…"]);
  assert.equal(await status.locator("[aria-current=step]").textContent(), "Contacted");

  // A stale page: someone else moved the lead meanwhile. The change is refused in place and the latest is shown.
  const { rows: [created] } = await admin.query("select id from leads where workspace_id = $1", [ws.id]);
  await admin.query("update leads set status = 'QUALIFIED', version = version + 1 where id = $1", [created.id]);
  await status.getByRole("button", { name: "Qualified" }).click();
  await status.getByText("This lead changed since you loaded it", { exact: false }).waitFor();
  await status.getByRole("button", { name: "Back to Contacted (correction)" }).waitFor();
  assert.equal((await admin.query("select status from leads where id = $1", [created.id])).rows[0].status, "QUALIFIED");

  // Disqualify: the reason is required and bounded; it shows as text on the read-only banner afterwards.
  await status.getByRole("button", { name: "Disqualify…" }).click();
  const disqualify = page.getByRole("alertdialog", { name: /^Disqualify/ });
  await disqualify.getByRole("button", { name: "Disqualify lead" }).click();
  await disqualify.getByText("Enter a reason of up to 500 characters.").waitFor();
  await disqualify.getByLabel("Reason").fill("x".repeat(501));
  await disqualify.getByText("501 / 500").waitFor();
  await disqualify.getByRole("button", { name: "Disqualify lead" }).click();
  await disqualify.getByText("Enter a reason of up to 500 characters.").waitFor();
  assert.equal((await admin.query("select status from leads where id = $1", [created.id])).rows[0].status, "QUALIFIED", "nothing saved");
  await disqualify.getByLabel("Reason").fill(`Budget frozen ${xss}\nCall again next year`);
  await disqualify.getByRole("button", { name: "Disqualify lead" }).click();
  await page.getByText("Lead disqualified.").waitFor();
  await page.getByText(`Budget frozen ${xss}`, { exact: false }).waitFor();
  await page.getByText("This lead is read-only. It can still be archived.").waitFor();
  assert.equal(await page.getByRole("region", { name: "Status" }).count(), 0, "no status control on a final lead");
  for (const name of ["Edit", "Assign…", "Reassign…"]) assert.equal(await page.getByRole("button", { name, exact: true }).count(), 0, name);
  await page.getByRole("button", { name: /^More actions/ }).waitFor();
  await noOverflow(page, "disqualified lead", "lead-disqualified");

  // The list: badges, chips in the URL, source filter, search, markup as text, stacked rows on phones.
  await admin.query(
    `insert into leads (workspace_id, first_name, last_name, company_name, email, source, status, owner_membership_id)
     values ($1, 'Jordan', 'Price', 'Brightside Bakery', 'jordan@brightside.test', 'REFERRAL', 'NEW', $2),
            ($1, null, null, $3, null, 'WEBSITE', 'CONTACTED', $2),
            ($1, 'Mia', 'Hoffmann', null, null, 'EVENT', 'NEW', null),
            ($1, 'Rae''s', 'Prospect', null, 'rae@prospect.test', null, 'NEW', $4)`,
    [ws.id, ownerId, `Kestrel ${xss} ${"Interiors ".repeat(18)}`.trim().slice(0, 200), repId],
  );
  await page.goto(base);
  await page.getByRole("link", { name: "Jordan Price" }).waitFor();
  await page.getByText("Showing 1–5 of 5").waitFor();
  await page.getByRole("row", { name: /Jordan Price/ }).getByText("Brightside Bakery").waitFor();
  await page.getByText(`Kestrel ${xss}`, { exact: false }).first().waitFor();
  await noOverflow(page, "leads list", "leads-list");
  await page.setViewportSize({ width: 320, height: 800 });
  await page.getByRole("list", { name: "Leads" }).waitFor();
  assert.equal(await page.getByRole("region", { name: "Leads" }).isVisible(), false);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("button", { name: "Contacted", exact: true }).click();
  await page.waitForURL(/status=NEW&status=CONTACTED/);
  await page.getByText("Showing 1–4 of 4").waitFor();
  assert.equal(await page.getByRole("button", { name: "New", exact: true }).getAttribute("aria-pressed"), "true");
  await pick(page, page.getByLabel("Source"), "Event");
  await page.waitForURL(/source=EVENT/);
  await page.getByText("Showing 1–1 of 1").waitFor();
  await page.getByLabel("Search leads").fill("nobody here");
  await page.getByRole("heading", { name: "No leads match “nobody here”" }).waitFor();
  await page.getByRole("button", { name: "Clear filters" }).first().click();
  await page.getByText("Showing 1–5 of 5").waitFor();

  // Assign an unassigned lead: titled "Assign", and the Owner is never offered for themselves (AC-LEA-011).
  await page.getByRole("button", { name: "Actions for Mia Hoffmann" }).click();
  await page.getByRole("menuitem", { name: "Assign…" }).click();
  const assign = page.getByRole("dialog", { name: "Assign Mia Hoffmann" });
  await assign.getByRole("button", { name: "Assign" }).click();
  await assign.getByText("Choose the new owner.").waitFor();
  await assign.getByRole("button", { name: "New owner" }).click();
  assert.equal(await page.getByRole("option", { name: /Sam Lee/ }).count(), 0, "no self-claim offered");
  await page.keyboard.press("Escape");
  await choose(page, assign, "New owner", "rae", /Rae Rep/);
  await assign.getByRole("button", { name: "Assign" }).click();
  await page.getByText("Lead assigned.").waitFor();
  await page.getByRole("row", { name: /Mia Hoffmann/ }).getByText("Rae Rep").waitFor();

  // Archive from the row menu: it leaves the default list and appears under Archived.
  await page.getByRole("button", { name: "Actions for Jordan Price" }).click();
  await page.getByRole("menuitem", { name: "Archive…" }).click();
  await page.getByRole("alertdialog", { name: "Archive Jordan Price?" }).getByRole("button", { name: "Archive lead" }).click();
  await page.getByText("Lead archived.").waitFor();
  await page.getByRole("link", { name: "Jordan Price" }).waitFor({ state: "detached" });
  await page.getByRole("button", { name: "Archived" }).click();
  await page.getByRole("link", { name: "Jordan Price" }).waitFor();

  // The Rep: their own lead has Edit and the status control but no Assign or archive; the Owner's lead looks missing.
  const { rows: [raes] } = await admin.query("select id from leads where first_name = 'Rae''s'");
  await repPage.goto(`${base}/${raes.id}`);
  await repPage.getByRole("heading", { name: "Rae's Prospect" }).waitFor();
  await repPage.getByRole("button", { name: "Edit" }).waitFor();
  await repPage.getByRole("region", { name: "Status" }).getByRole("button", { name: "Contacted" }).waitFor();
  assert.equal(await repPage.getByRole("button", { name: /Assign/ }).count(), 0);
  assert.equal(await repPage.getByRole("button", { name: /^More actions/ }).count(), 0);
  // Editing clears the last identifying field? Refused in the form before any request.
  await repPage.getByRole("button", { name: "Edit" }).click();
  const edit = repPage.getByRole("dialog", { name: "Edit lead" });
  for (const label of ["First name", "Last name", "Email"]) await edit.getByLabel(label).fill("");
  await edit.getByRole("button", { name: "Save changes" }).click();
  await edit.getByText("Enter a last name.").waitFor();
  await edit.getByRole("button", { name: "Cancel" }).click();
  await repPage.goto(`${base}/${created.id}`);
  await repPage.getByRole("heading", { name: "Lead not found" }).waitFor();

  // The workspace's default region answers after the form was filled in (a slow connection): what was typed stays,
  // the untouched region takes the default, and a national number saves with it.
  const slowPage = await open(owner);
  let releaseSettings;
  const settingsHeld = new Promise((resolve) => {
    releaseSettings = resolve;
  });
  let settingsAsked;
  const settingsRequested = new Promise((resolve) => {
    settingsAsked = resolve;
  });
  await slowPage.route(`**/api/v1/workspaces/${ws.id}`, async (route) => {
    settingsAsked();
    await settingsHeld;
    await route.continue();
  });
  await slowPage.goto(base);
  await slowPage.getByRole("button", { name: "New lead" }).first().click();
  const slow = slowPage.getByRole("dialog", { name: "New lead" });
  await settingsRequested;
  await slow.getByLabel("Last name").fill("Late Region");
  await slow.getByRole("button", { name: "Create lead" }).click();
  await slow.getByText("Enter an email address or a phone number.").waitFor();
  await slow.getByLabel("Phone", { exact: true }).fill("020 7946 0123");
  releaseSettings();
  await slowPage.waitForResponse((response) => response.url().endsWith(`/api/v1/workspaces/${ws.id}`));
  // The answer has rendered once the region shows the default.
  const region = slow.getByRole("button", { name: "Phone country" });
  await slowPage.waitForFunction((button) => /United Kingdom/.test(button.textContent), await region.elementHandle());
  assert.equal(await slow.getByLabel("Last name").inputValue(), "Late Region", "typed input survives the late answer");
  assert.equal(await slow.getByLabel("Phone", { exact: true }).inputValue(), "020 7946 0123");
  await slow.getByRole("button", { name: "Create lead" }).click();
  await slowPage.getByText("Lead created.").waitFor();
  assert.equal(
    (await admin.query("select phone from leads where workspace_id = $1 and last_name = 'Late Region'", [ws.id])).rows[0]?.phone,
    "+442079460123",
    "the national number was saved with the default region",
  );
  await slowPage.close();

  assert.deepEqual(dialogs, [], "no script ran from any value");
  assert.deepEqual(errors, [], "no page errors");
});
