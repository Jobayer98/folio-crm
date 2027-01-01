import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { client, startStack } from "./stack.mjs";
import { hasFocus } from "./ui-ready.mjs";
import { startWeb } from "./web-server.mjs";
import { freePort } from "./free-port.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const widths = [320, 375, 768, 1024, 1440];
const xss = "<img src=x onerror=alert(1)>";
const template = [
  { name: "New", category: "OPEN", probability: 10 },
  { name: "Won", category: "WON", probability: 100 },
  { name: "Lost", category: "LOST", probability: 0 },
];

// TC-LEA-008 Browser, lead conversion (WF-10): Convert appears only for a Qualified lead; the dialog pre-fills the
// contact and company from the lead, marks required fields and refuses bad input before sending; a conversion with a
// deal shows the Converted banner with links to the records; an email already in use is explained on the field; a
// lead converted elsewhere closes the dialog with an explanation; reusing an existing contact leaves it unchanged;
// markup is text; no sideways page scroll from 320 to 1440 px. D65 (AC-LEA-035): an archived Qualified lead offers no
// Convert and says to restore it; a lead archived while the dialog is open closes it with that explanation; after
// restoring it Convert is offered again.
test("TC-LEA-008 lead conversion dialog in Chromium", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_lead_conversion_ui_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());

  const owner = await user("Sam Lee");
  const rep = await user("Rae Rep");
  const otherRep = await user("Otto Rep");
  const ws = await workspace("Northwind Studio", [{ user: owner, role: "OWNER" }, { user: rep, role: "REP" }, { user: otherRep, role: "REP" }]);
  const W = `/api/v1/workspaces/${ws.id}`;
  assert.equal((await call("POST", "/api/v1/workspaces/{workspaceId}/pipelines", { path: `${W}/pipelines`, as: owner, body: { name: "New business", stages: template } })).status, 201);
  const lead = async (as, body, status = "QUALIFIED") => {
    const created = await call("POST", "/api/v1/workspaces/{workspaceId}/leads", { path: `${W}/leads`, as, body });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    if (status === "NEW") return created.body.data;
    const moved = await call("POST", "/api/v1/workspaces/{workspaceId}/leads/{leadId}/transition", {
      path: `${W}/leads/${created.body.data.id}/transition`,
      as,
      body: { expectedVersion: 1, toStatus: status },
    });
    return moved.body.data;
  };
  const priya = await lead(rep, { firstName: "Priya", lastName: "Shah", companyName: xss, email: `${randomUUID()}@example.test`, phone: "+442071838750" });
  const fresh = await lead(rep, { lastName: "Not Yet", email: `${randomUUID()}@example.test` }, "NEW");
  const taken = `${randomUUID()}@example.test`;
  await call("POST", "/api/v1/workspaces/{workspaceId}/contacts", { path: `${W}/contacts`, as: otherRep, body: { lastName: "Hidden", email: taken } });
  const clash = await lead(rep, { lastName: "Clash", email: taken });
  const race = await lead(rep, { lastName: "Race", email: `${randomUUID()}@example.test` });
  const known = (await call("POST", "/api/v1/workspaces/{workspaceId}/contacts", { path: `${W}/contacts`, as: rep, body: { firstName: "Known", lastName: "Person", email: `${randomUUID()}@example.test` } })).body.data;
  const reuse = await lead(rep, { lastName: "Reuser", email: `${randomUUID()}@example.test` });
  const shelved = await lead(rep, { lastName: "Shelved", email: `${randomUUID()}@example.test` });
  const archiveLead = (id, version, headers = {}) =>
    call("DELETE", "/api/v1/workspaces/{workspaceId}/leads/{leadId}", { path: `${W}/leads/${id}?expectedVersion=${version}`, as: owner, headers });
  assert.equal((await archiveLead(shelved.id, shelved.version)).status, 204);
  const archivedLater = await lead(rep, { lastName: "Archived Later", email: `${randomUUID()}@example.test` });
  assert.equal((await call("POST", "/api/v1/workspaces/{workspaceId}/companies", { path: `${W}/companies`, as: rep, body: { name: "Harbor Goods" } })).status, 201);
  // Setup goes through the API with the test client's Origin; the browser's Origin is configured afterwards.
  const web = await startWeb(new URL(await app.getUrl()).port);
  cleanup.push(() => web.close());
  process.env.WEB_ORIGIN = web.origin;
  const counts = async () =>
    (await admin.query("select (select count(*) from contacts)::int c, (select count(*) from companies)::int co, (select count(*) from deals)::int d")).rows[0];

  const browser = await chromium.launch();
  cleanup.push(() => browser.close());
  const dialogs = [];
  const errors = [];
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "en-GB", reducedMotion: "reduce" });
  await context.addCookies([{ name: "folio_access", value: rep.cookie.split("=")[1], url: web.origin, httpOnly: true, sameSite: "Lax" }]);
  const page = await context.newPage();
  page.on("dialog", (dialog) => {
    dialogs.push(dialog.message());
    void dialog.dismiss();
  });
  page.on("pageerror", (error) => errors.push(error.message));
  const snap = async (name) => {
    if (shots) await page.screenshot({ path: join(shots, `${name}.png`), fullPage: true });
  };
  async function noOverflow(label, shot) {
    for (const width of widths) {
      await page.setViewportSize({ width, height: 800 });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow <= 0, `${label} overflows by ${overflow}px at ${width}px`);
      if (shot && (width === 320 || width === 1440)) await snap(`${shot}-${width}`);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  }
  const leadPage = (id) => page.goto(`${web.origin}/w/${ws.id}/leads/${id}`);

  // A New lead offers no Convert.
  await leadPage(fresh.id);
  await page.getByRole("heading", { level: 1, name: "Not Yet" }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Convert…" }).count(), 0);

  // A Qualified lead: the dialog opens pre-filled from the lead.
  await leadPage(priya.id);
  await page.getByRole("button", { name: "Convert…" }).click();
  const dialog = page.getByRole("dialog", { name: "Convert Priya Shah" });
  await dialog.waitFor();
  await dialog.getByText("The new records will belong to Rae Rep.").waitFor();
  assert.equal(await dialog.getByLabel("Create a new contact").isChecked(), true);
  assert.equal(await dialog.getByLabel("First name").inputValue(), "Priya");
  assert.equal(await dialog.getByLabel("Last name").inputValue(), "Shah");
  assert.equal(await dialog.getByLabel("Phone").inputValue(), "+44 20 7183 8750");
  assert.equal(await dialog.getByLabel("Create a company").isChecked(), true, "the lead has a company name");
  assert.equal(await dialog.getByLabel("Company name").inputValue(), xss);
  await noOverflow("convert dialog", "convert-dialog");
  // Naming a company that already exists warns before a second one is created; saving is not blocked.
  const similar = dialog.getByRole("link", { name: /^Harbor Goods/ });
  assert.equal(await similar.count(), 0);
  await dialog.getByLabel("Company name").fill("Harbor Goods");
  await similar.waitFor();
  await dialog.getByLabel("Company name").fill(xss);
  await similar.waitFor({ state: "detached" });

  // Required fields are refused before anything is sent.
  await dialog.getByLabel("Last name").fill("");
  await dialog.getByLabel("Also create a deal").check();
  await dialog.getByLabel("Amount (EUR)").fill("1.234");
  const before = await counts();
  await dialog.getByRole("button", { name: "Convert lead" }).click();
  await dialog.getByText("Enter a last name.").waitFor();
  await dialog.getByText("Enter a title.").waitFor();
  await dialog.getByText(/^Enter an amount from 0/).waitFor();
  assert.equal(await hasFocus(page.locator("#convert-last-name")), true, "focus goes to the first error");
  assert.deepEqual(await counts(), before, "nothing was sent");
  await snap("convert-dialog-errors-1440");

  // Convert with a deal: banner, links, and the deal names the contact as primary.
  await dialog.getByLabel("Last name").fill("Shah");
  await dialog.getByLabel("Deal title").fill("Showroom fit-out");
  await dialog.getByLabel("Amount (EUR)").fill("12500");
  await dialog.getByRole("button", { name: "Convert lead" }).click();
  await dialog.waitFor({ state: "detached" });
  await page.getByRole("status").filter({ hasText: "Lead converted." }).waitFor();
  await page.getByText(/^Converted on /).waitFor();
  assert.equal(await page.getByRole("button", { name: "Convert…" }).count(), 0, "a converted lead is final");
  assert.equal(await page.locator("img[src=x]").count(), 0, "markup is never rendered");
  await noOverflow("converted lead", "lead-converted");
  await page.getByRole("link", { name: "Open deal" }).click();
  await page.getByRole("heading", { level: 1, name: "Showroom fit-out" }).waitFor();
  await page.getByRole("region", { name: "Contacts" }).getByText("Primary").waitFor();
  await page.getByRole("link", { name: xss }).waitFor();

  // An email an active contact already uses: explained on the field, nothing kept, the dialog stays open.
  await leadPage(clash.id);
  await page.getByRole("button", { name: "Convert…" }).click();
  const clashDialog = page.getByRole("dialog", { name: "Convert Clash" });
  const beforeClash = await counts();
  await clashDialog.getByRole("button", { name: "Convert lead" }).click();
  await clashDialog.getByText(/An active contact already uses this email address/).waitFor();
  assert.equal(await clashDialog.getByLabel("Email").getAttribute("aria-invalid"), "true");
  assert.doesNotMatch(await clashDialog.textContent(), /Hidden/, "nothing about the other contact");
  assert.deepEqual(await counts(), beforeClash);
  await snap("convert-email-in-use-1440");
  await clashDialog.getByRole("button", { name: "Cancel" }).click();

  // Converted elsewhere while the dialog was open: the dialog closes and says why.
  await leadPage(race.id);
  await page.getByRole("button", { name: "Convert…" }).click();
  const raceDialog = page.getByRole("dialog", { name: "Convert Race" });
  await raceDialog.waitFor();
  const elsewhere = await call("POST", "/api/v1/workspaces/{workspaceId}/leads/{leadId}/convert", {
    path: `${W}/leads/${race.id}/convert`,
    as: owner,
    body: { contact: { mode: "create", fields: { lastName: "Race", email: race.email } }, company: { mode: "none" } },
    headers: { "Idempotency-Key": randomUUID(), Origin: web.origin },
  });
  assert.equal(elsewhere.status, 200, JSON.stringify(elsewhere.body));
  await raceDialog.getByRole("button", { name: "Convert lead" }).click();
  await raceDialog.waitFor({ state: "detached" });
  await page.getByRole("status").filter({ hasText: "already converted or disqualified" }).waitFor();
  await page.getByText(/^Converted on /).waitFor();

  // Reuse an existing contact: it is unchanged, and no company or deal is made.
  const knownBefore = (await admin.query("select * from contacts where id = $1", [known.id])).rows[0];
  await leadPage(reuse.id);
  await page.getByRole("button", { name: "Convert…" }).click();
  const reuseDialog = page.getByRole("dialog", { name: "Convert Reuser" });
  await reuseDialog.getByLabel("Use an existing contact").check();
  await reuseDialog.getByRole("button", { name: "Convert lead" }).click();
  await reuseDialog.getByText("Choose a contact.").waitFor();
  await reuseDialog.getByRole("button", { name: "Contact" }).click();
  await page.getByRole("combobox", { name: "Contact: search" }).fill("Known");
  await page.getByRole("option", { name: /Known Person/ }).click();
  assert.equal(await reuseDialog.getByLabel("No company").isChecked(), true, "no company name on this lead");
  await reuseDialog.getByRole("button", { name: "Convert lead" }).click();
  await reuseDialog.waitFor({ state: "detached" });
  await page.getByRole("status").filter({ hasText: "Lead converted." }).waitFor();
  assert.deepEqual((await admin.query("select * from contacts where id = $1", [known.id])).rows[0], knownBefore);
  assert.equal((await admin.query("select converted_contact_id from leads where id = $1", [reuse.id])).rows[0].converted_contact_id, known.id);

  // D65: an archived Qualified lead offers no Convert, and the banner says how to convert it.
  await leadPage(shelved.id);
  await page.getByRole("heading", { level: 1, name: "Shelved" }).waitFor();
  await page.getByText("It must be restored before it can be converted.").waitFor();
  assert.equal(await page.getByRole("button", { name: "Convert…" }).count(), 0, "archived leads are not convertible");
  assert.equal(await page.getByRole("button", { name: "Restore lead" }).count(), 0, "Reps hold no leads.archive");
  await snap("lead-archived-qualified-1440");

  // Archived while the dialog is open: the server refuses with LEAD_ARCHIVED, the dialog closes and says why.
  await leadPage(archivedLater.id);
  await page.getByRole("button", { name: "Convert…" }).click();
  const laterDialog = page.getByRole("dialog", { name: "Convert Archived Later" });
  await laterDialog.waitFor();
  const beforeArchived = await counts();
  assert.equal((await archiveLead(archivedLater.id, archivedLater.version, { Origin: web.origin })).status, 204);
  await laterDialog.getByRole("button", { name: "Convert lead" }).click();
  await laterDialog.waitFor({ state: "detached" });
  await page.getByRole("status").filter({ hasText: "was archived, so it was not converted" }).waitFor();
  // The refetched lead shows the archived banner (the toast carries the same advice, so wait for the banner itself).
  await page.getByRole("status").filter({ hasText: "This lead is archived." }).waitFor();
  await page.getByRole("button", { name: "Convert…" }).waitFor({ state: "detached" });
  assert.deepEqual(await counts(), beforeArchived, "nothing was created");

  // The Owner restores it; Convert is offered again, and the status was kept.
  const ownerContext = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "en-GB", reducedMotion: "reduce" });
  await ownerContext.addCookies([{ name: "folio_access", value: owner.cookie.split("=")[1], url: web.origin, httpOnly: true, sameSite: "Lax" }]);
  const ownerPage = await ownerContext.newPage();
  ownerPage.on("pageerror", (error) => errors.push(error.message));
  await ownerPage.goto(`${web.origin}/w/${ws.id}/leads/${shelved.id}`);
  await ownerPage.getByText("Restore it to convert it.").waitFor();
  await ownerPage.getByRole("button", { name: "Restore lead" }).click();
  await ownerPage.getByRole("dialog", { name: "Restore Shelved?" }).getByRole("button", { name: "Restore lead" }).click();
  await ownerPage.getByRole("button", { name: "Convert…" }).waitFor();
  assert.equal(await ownerPage.getByText("Restore it to convert it.").count(), 0);
  assert.equal((await admin.query("select status from leads where id = $1", [shelved.id])).rows[0].status, "QUALIFIED");

  assert.deepEqual(dialogs, []);
  assert.deepEqual(errors, []);
});
