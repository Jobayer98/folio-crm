import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { startStack } from "./stack.mjs";
import { startWeb } from "./web-server.mjs";
import { freePort } from "./free-port.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const xss = "<img src=x onerror=alert(1)>";

// TC-CUS-007 and TC-LEA-008 Browser: the duplicate-hint panel in the contact, company and lead forms
// (wireframe C04) in Chromium. Covers AC-CUS-022 (national phone with region), AC-CUS-023 and AC-LEA-016 (no panel for
// matches the viewer cannot see), AC-CUS-019 (archived records never hinted), AC-LEA-004 (the other lead is shown and
// the lead still saves), the hint side of AC-CUS-026 (markup as text), links that open in a new tab, the debounce, a
// failed hint (429 or network) that hides the panel without blocking save, and no sideways scroll at 320 px.
test("TC-CUS-007, TC-LEA-008 duplicate hints in the contact, company and lead forms", async (t) => {
  const { admin, user, workspace, count, cleanup } = await startStack(t, "folio_hints_ui_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const web = await startWeb(new URL(await app.getUrl()).port);
  cleanup.push(() => web.close());
  process.env.WEB_ORIGIN = web.origin;

  const owner = await user("Sam Lee");
  const rep = await user("Rae Rep");
  const otherRep = await user("Otto Rep");
  const ws = await workspace("Hint Studio", [{ user: owner, role: "OWNER" }, { user: rep, role: "REP" }, { user: otherRep, role: "REP" }]);
  const [ownerId, repId, otherRepId] = ws.memberships;
  await admin.query("update workspaces set default_phone_region = 'GB' where id = $1", [ws.id]);
  const insert = async (sql, params) => (await admin.query(sql, params)).rows[0].id;
  // Rae owns the company, so she sees its name next to her contact (BR-CUS-020).
  const northwind = await insert("insert into companies (workspace_id, name, domain, owner_membership_id) values ($1, 'Northwind Traders', 'northwind.example', $2) returning id", [ws.id, repId]);
  await insert("insert into companies (workspace_id, name, owner_membership_id, archived_at) values ($1, 'Northwind Archive', $2, now()) returning id", [ws.id, ownerId]);
  const sam = await insert(
    "insert into contacts (workspace_id, first_name, last_name, email, phone, company_id, owner_membership_id) values ($1, 'Sam', 'Okafor', 'sam@example.test', '+442079460018', $2, $3) returning id",
    [ws.id, northwind, repId],
  );
  const hostile = await insert("insert into contacts (workspace_id, first_name, last_name, phone, owner_membership_id) values ($1, $2, 'Hostile', '+442079460055', $3) returning id", [ws.id, xss, repId]);
  await insert("insert into contacts (workspace_id, first_name, last_name, email, owner_membership_id) values ($1, 'Hidden', 'Person', 'hidden@example.test', $2) returning id", [ws.id, otherRepId]);
  await insert("insert into contacts (workspace_id, first_name, last_name, email, owner_membership_id, archived_at) values ($1, 'Old', 'Contact', 'old@example.test', $2, now()) returning id", [ws.id, repId]);
  const jordan = await insert("insert into leads (workspace_id, first_name, last_name, email, phone, owner_membership_id) values ($1, 'Jordan', 'Price', 'jordan@example.test', '+447400123456', $2) returning id", [ws.id, repId]);
  await insert("insert into leads (workspace_id, last_name, email, owner_membership_id) values ($1, 'Secret', 'secret@example.test', $2) returning id", [ws.id, otherRepId]);

  const browser = await chromium.launch();
  cleanup.push(() => browser.close());
  const dialogs = [];
  const errors = [];
  const hintRequests = [];
  async function open(person, width = 1440) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: "en-GB", reducedMotion: "reduce" });
    await context.addCookies([{ name: "folio_access", value: person.cookie.split("=")[1], url: web.origin, httpOnly: true, sameSite: "Lax" }]);
    const page = await context.newPage();
    page.on("dialog", (dialog) => {
      dialogs.push(dialog.message());
      void dialog.dismiss();
    });
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("request", (request) => {
      if (request.url().includes("/duplicates?")) hintRequests.push(request.url());
    });
    return page;
  }
  const snap = async (page, name) => {
    if (shots) await page.screenshot({ path: join(shots, `${name}.png`), fullPage: true });
  };
  const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

  await t.test("contact form: an email match shows the panel with a new-tab link; national phone with region matches", async () => {
    const page = await open(rep);
    await page.goto(`${web.origin}/w/${ws.id}/contacts`);
    await page.getByRole("button", { name: "New contact" }).first().click();
    const form = page.getByRole("dialog", { name: "New contact" });
    const panel = form.locator("#contact-duplicates");
    assert.equal(await panel.getAttribute("role"), "status", "a live region");
    assert.equal(await panel.getAttribute("aria-live"), "polite");
    // Typing a partial email sends nothing; a complete one is checked once typing stops.
    hintRequests.length = 0;
    await form.getByLabel("Email").pressSequentially("SAM@example.test", { delay: 20 });
    await panel.getByRole("heading", { name: "This person may already exist" }).waitFor();
    assert.ok(hintRequests.length <= 2, `debounced: ${hintRequests.length} requests`);
    const link = panel.getByRole("link", { name: /Sam Okafor/ });
    assert.equal(await link.getAttribute("target"), "_blank");
    assert.equal(await link.getAttribute("rel"), "noopener noreferrer");
    assert.equal(await link.getAttribute("href"), `/w/${ws.id}/contacts/${sam}`);
    await panel.getByText("Northwind Traders").waitFor();
    await panel.getByText("Email matches").waitFor();
    await panel.getByText("You can still save.", { exact: true }).waitFor();
    // A record that does not exist yet has nothing to merge.
    assert.equal(await panel.getByRole("button", { name: /^Merge with/ }).count(), 0);
    await snap(page, "hints-contact-1440");
    // AC-CUS-022: a national number read in the chosen region (the workspace default, GB) matches the E.164 contact.
    await form.getByLabel("Email").fill("");
    await panel.getByRole("heading").waitFor({ state: "detached" });
    await form.getByLabel("Phone", { exact: true }).fill("020 7946 0018");
    await panel.getByText("Phone matches").waitFor();
    // Clearing the input clears the panel.
    await form.getByLabel("Phone", { exact: true }).fill("");
    await panel.getByRole("heading").waitFor({ state: "detached" });
    await page.close();
  });

  await t.test("AC-CUS-023, AC-CUS-019 hidden and archived contacts never show; markup in a match is text", async () => {
    const page = await open(rep);
    await page.goto(`${web.origin}/w/${ws.id}/contacts`);
    await page.getByRole("button", { name: "New contact" }).first().click();
    const form = page.getByRole("dialog", { name: "New contact" });
    const panel = form.locator("#contact-duplicates");
    for (const email of ["hidden@example.test", "old@example.test"]) {
      hintRequests.length = 0;
      await form.getByLabel("Email").fill(email);
      await page.waitForTimeout(900);
      assert.ok(hintRequests.some((url) => url.includes(encodeURIComponent(email))), `${email} was checked`);
      assert.equal(await panel.locator("section").count(), 0, `${email}: no panel`);
    }
    // W8 with hints: saving the hidden contact's email is refused, and neither the conflict nor a hint names them.
    await form.getByLabel("Last name").fill("Copy");
    await form.getByLabel("Email").fill("hidden@example.test");
    await form.getByRole("button", { name: "Create contact" }).click();
    await form.getByText("Another active contact already uses this email address.").first().waitFor();
    assert.ok(!(await form.textContent()).includes("Hidden"), "nothing in the dialog names the hidden contact");
    // AC-CUS-026: a matched contact's name with markup is shown as text and runs nothing.
    await form.getByLabel("Email").fill("");
    await form.getByLabel("Phone", { exact: true }).fill("+44 20 7946 0055");
    await panel.getByRole("link", { name: new RegExp(xss.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) }).waitFor();
    assert.equal(await panel.locator("img").count(), 0, "no element was created from the name");
    assert.equal(await panel.getByRole("link").getAttribute("href"), `/w/${ws.id}/contacts/${hostile}`);
    await page.close();
  });

  await t.test("a failed hint (429 or network) hides the panel and saving still works", async () => {
    const page = await open(rep);
    let mode = "429";
    await page.route("**/contacts/duplicates?*", (route) =>
      mode === "429"
        ? route.fulfill({ status: 429, contentType: "application/json", headers: { "Retry-After": "30" }, body: JSON.stringify({ error: { code: "RATE_LIMITED", message: "Too many attempts. Try again later.", requestId: "x" } }) })
        : route.abort("failed"),
    );
    await page.goto(`${web.origin}/w/${ws.id}/contacts`);
    await page.getByRole("button", { name: "New contact" }).first().click();
    const form = page.getByRole("dialog", { name: "New contact" });
    await form.getByLabel("Last name").fill("Okafor");
    await form.getByLabel("Phone", { exact: true }).fill("020 7946 0018");
    await page.waitForTimeout(900);
    assert.equal(await form.locator("#contact-duplicates section").count(), 0, "429: no panel");
    assert.equal(await form.getByRole("alert").count(), 0, "429: no error shown in the form");
    mode = "abort";
    await form.getByLabel("Phone", { exact: true }).fill("020 7946 0019");
    await page.waitForTimeout(900);
    assert.equal(await form.locator("#contact-duplicates section").count(), 0, "network: no panel");
    await form.getByRole("button", { name: "Create contact" }).click();
    await form.waitFor({ state: "detached" });
    assert.equal(await count("select count(*) from contacts where workspace_id = $1 and phone = '+442079460019'", [ws.id]), 1, "saved");
    await page.close();
  });

  await t.test("contact edit form: the contact never matches itself", async () => {
    const page = await open(rep);
    await page.goto(`${web.origin}/w/${ws.id}/contacts/${sam}`);
    hintRequests.length = 0;
    await page.getByRole("button", { name: "Edit" }).click();
    const form = page.getByRole("dialog", { name: "Edit contact" });
    await form.getByLabel("Email").waitFor();
    await page.waitForTimeout(900);
    assert.ok(hintRequests.some((url) => url.includes(`excludeId=${sam}`)), "the edited contact is excluded");
    assert.equal(await form.locator("#contact-duplicates section").count(), 0, "no panel for itself");
    await page.close();
  });

  await t.test("company form: similar names and an equal domain; archived companies are absent (AC-CUS-019)", async () => {
    const page = await open(owner);
    await page.goto(`${web.origin}/w/${ws.id}/companies`);
    await page.getByRole("button", { name: "New company" }).first().click();
    const form = page.getByRole("dialog", { name: "New company" });
    const panel = form.locator("#company-duplicates");
    await form.getByLabel("Name").fill("northwind");
    await panel.getByRole("heading", { name: "Similar companies" }).waitFor();
    const names = (await panel.getByRole("link").allInnerTexts()).map((text) => text.split("\n")[0]);
    assert.deepEqual(names, ["Northwind Traders"], "the archived one is absent");
    await panel.getByText("(opens in a new tab)").first().waitFor({ state: "attached" });
    await panel.getByText("Name matches").waitFor();
    await form.getByLabel("Name").fill("Acme");
    await form.getByLabel("Domain").fill("NORTHWIND.example");
    await panel.getByText("Domain matches").waitFor();
    await snap(page, "hints-company-1440");
    // Saving is never blocked by a hint.
    await form.getByLabel("Domain").fill("");
    await form.getByLabel("Name").fill("Northwind Traders");
    await panel.getByText("Name matches").waitFor();
    await form.getByRole("button", { name: "Create company" }).click();
    await form.waitFor({ state: "detached" });
    assert.equal(await count("select count(*) from companies where workspace_id = $1 and name = 'Northwind Traders'", [ws.id]), 2);
    await page.close();
  });

  await t.test("AC-LEA-004, AC-LEA-016 lead form: the other lead and the contact are shown; hidden leads are not; it saves", async () => {
    const page = await open(rep);
    await page.goto(`${web.origin}/w/${ws.id}/leads`);
    await page.getByRole("button", { name: "New lead" }).first().click();
    const form = page.getByRole("dialog", { name: "New lead" });
    const panel = form.locator("#lead-duplicates");
    await form.getByLabel("Last name").fill("Price");
    await form.getByLabel("Email").fill("secret@example.test");
    await page.waitForTimeout(900);
    assert.equal(await panel.locator("section").count(), 0, "AC-LEA-016: Otto's lead is not shown to Rae");
    await form.getByLabel("Email").fill("jordan@example.test");
    await panel.getByRole("heading", { name: "Possible duplicates" }).waitFor();
    const lead = panel.getByRole("link", { name: /Jordan Price/ });
    assert.equal(await lead.getAttribute("href"), `/w/${ws.id}/leads/${jordan}`);
    await panel.getByText("Lead · New").waitFor();
    await panel.getByText("Lead emails and phone numbers don't have to be unique. You can still save.").waitFor();
    // The same number as a contact and as a lead, typed in national form.
    await form.getByLabel("Email").fill("");
    await form.getByLabel("Phone", { exact: true }).fill("020 7946 0018");
    await panel.getByText("Contact · Northwind Traders").waitFor();
    await form.getByLabel("Phone", { exact: true }).fill("");
    await form.getByLabel("Email").fill("jordan@example.test");
    await panel.getByText("Lead · New").waitFor();
    await snap(page, "hints-lead-1440");
    await form.getByRole("button", { name: "Create lead" }).click();
    await form.waitFor({ state: "detached" });
    assert.equal(await count("select count(*) from leads where workspace_id = $1 and normalized_email = 'jordan@example.test'", [ws.id]), 2, "saved anyway");
    await page.close();
  });

  await t.test("AC-CUS-026 markup in a matched company name is text in the hint", async () => {
    await insert("insert into companies (workspace_id, name, owner_membership_id) values ($1, $2, $3) returning id", [ws.id, `${xss} Corp`, ownerId]);
    const page = await open(owner);
    await page.goto(`${web.origin}/w/${ws.id}/companies`);
    await page.getByRole("button", { name: "New company" }).first().click();
    const form = page.getByRole("dialog", { name: "New company" });
    const panel = form.locator("#company-duplicates");
    await form.getByLabel("Name").fill("<img");
    await panel.getByText(`${xss} Corp`).waitFor();
    assert.equal(await panel.locator("img").count(), 0, "no element was created from the name");
    await page.close();
  });

  await t.test("race: a slow older hint never replaces the answer for newer input", async () => {
    const page = await open(rep);
    // The first request (Sam's email) is held for 2 s; the second (an unknown email) answers at once.
    let held = 0;
    await page.route("**/contacts/duplicates?*", async (route) => {
      if (route.request().url().includes("sam%40example.test") && held === 0) {
        held += 1;
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
      await route.continue().catch(() => undefined); // an aborted request can no longer continue
    });
    await page.goto(`${web.origin}/w/${ws.id}/contacts`);
    await page.getByRole("button", { name: "New contact" }).first().click();
    const form = page.getByRole("dialog", { name: "New contact" });
    await form.getByLabel("Email").fill("sam@example.test");
    await page.waitForTimeout(500); // the held request is now in flight
    await form.getByLabel("Email").fill("nobody-else@example.test");
    await page.waitForTimeout(2800); // past the held request's release
    assert.equal(held, 1, "the older request was held");
    assert.equal(await form.locator("#contact-duplicates section").count(), 0, "the newer, empty answer stands");
    await page.close();
  });

  await t.test("320 px: the panel wraps without sideways scroll", async () => {
    const page = await open(rep, 320);
    await page.goto(`${web.origin}/w/${ws.id}/leads`);
    await page.getByRole("button", { name: "New lead" }).first().click();
    const form = page.getByRole("dialog", { name: "New lead" });
    await form.getByLabel("Email").fill("jordan@example.test");
    await form.locator("#lead-duplicates").getByRole("heading").waitFor();
    assert.ok((await overflow(page)) <= 0, "no sideways scroll at 320 px");
    const box = await form.locator("#lead-duplicates section").boundingBox();
    assert.ok(box && box.x >= 0 && box.x + box.width <= 320, `panel inside the viewport: ${JSON.stringify(box)}`);
    await snap(page, "hints-lead-320");
    await page.close();
  });

  assert.deepEqual(dialogs, [], "no script ran from any name");
  assert.deepEqual(errors, [], "no page errors");
});
