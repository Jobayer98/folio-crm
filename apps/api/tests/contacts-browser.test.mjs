import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { chosen } from "./combobox.mjs";
import { startStack } from "./stack.mjs";
import { startWeb } from "./web-server.mjs";
import { freePort } from "./free-port.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const widths = [320, 375, 768, 1024, 1440];
const xss = "<img src=x onerror=alert(1)>";

// TC-CUS-007 Browser: contacts list, detail and form, and the company's Contacts section, in Chromium at
// 320–1440 px. Covers AC-CUS-027 (empty states), the form's name, email and company rules with server conflicts in
// place (AC-CUS-003, AC-CUS-008, AC-CUS-020 in the UI), the company picker, "Restricted company" without a link
// (AC-CUS-013), a company's visible contacts without a count (AC-CUS-014), archive and the restore conflict
// (AC-CUS-021), filters in the URL, markup rendered as text (the C02 side of AC-CUS-026) and no sideways scroll.
test("TC-CUS-007 contacts list, detail and form in Chromium", async (t) => {
  const { admin, user, workspace, count, cleanup } = await startStack(t, "folio_contacts_ui_test");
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
  const base = `${web.origin}/w/${ws.id}/contacts`;
  const company = async (name, ownerMembershipId, archived = false) =>
    (
      await admin.query(
        `insert into companies (workspace_id, name, owner_membership_id, archived_at) values ($1, $2, $3, ${archived ? "now()" : "null"}) returning id`,
        [ws.id, name, ownerMembershipId],
      )
    ).rows[0].id;
  const northwind = await company("Northwind Traders", ownerId);
  await company("Northfield Dental", ownerId);
  const gone = await company("Gone Logistics", ownerId, true);

  const browser = await chromium.launch();
  cleanup.push(() => browser.close());
  const dialogs = [];
  const errors = [];
  async function open(person) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "en-GB", reducedMotion: "reduce" });
    await context.addCookies([
      { name: "folio_access", value: person.cookie.split("=")[1], url: web.origin, httpOnly: true, sameSite: "Lax" },
    ]);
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

  // AC-CUS-027 empty states; Contacts is in the navigation for every role.
  const repPage = await open(rep);
  await repPage.goto(`${web.origin}/w/${ws.id}`);
  await repPage.getByRole("link", { name: "Contacts" }).click();
  await repPage.getByRole("heading", { name: "No contacts yet" }).waitFor();
  assert.equal(await repPage.getByRole("button", { name: "New contact" }).count(), 2, "header and empty state");
  assert.equal(await repPage.getByRole("button", { name: "Owner", exact: true }).count(), 0, "Reps get no owner filter");
  await repPage.getByRole("button", { name: "Archived" }).click();
  await repPage.getByRole("heading", { name: "No archived contacts" }).waitFor();
  assert.match(repPage.url(), /status=archived/, "filters live in the URL");

  // Create through the dialog: the name rule on submit, the email rule on leaving the field, the company picker.
  const page = await open(owner);
  await page.goto(base);
  await page.getByRole("heading", { name: "No contacts yet" }).waitFor();
  await page.getByRole("button", { name: "New contact" }).first().click();
  const form = page.getByRole("dialog", { name: "New contact" });
  // D62: Last name carries the red *; "Email or phone" is one required group with its own * and hint; First name
  // and the email and phone inputs carry no marker of their own.
  await form.getByText("Fields marked * are required.").waitFor();
  const marker = (selector) => page.evaluate((sel) => getComputedStyle(document.querySelector(sel), "::after").content, selector);
  assert.match(await marker('label[for="contact-last-name"]'), /\*/);
  assert.equal(await marker('label[for="contact-first-name"]'), "none");
  assert.equal(await marker('label[for="contact-email"]'), "none");
  await form.getByRole("group", { name: "Email or phone" }).waitFor();
  assert.match(await marker("legend.label-required"), /\*/);
  await form.getByText("Enter an email address, a phone number or both.").waitFor();
  // Tabbing past an empty email does not flag the group; submitting does, after the last name (AC-CUS-003).
  await form.getByLabel("Email").focus();
  await form.getByLabel("Job title").focus();
  assert.equal(await form.getByText("Enter an email address or a phone number.").count(), 0);
  await form.getByRole("button", { name: "Create contact" }).click();
  await form.getByText("Enter a last name.").waitFor();
  assert.equal(await form.getByLabel("Last name").getAttribute("aria-invalid"), "true");
  await form.getByLabel("Last name").fill("Okafor");
  await form.getByText("Enter a last name.").waitFor({ state: "detached" });
  await form.getByRole("button", { name: "Create contact" }).click();
  await form.getByText("Enter an email address or a phone number.").waitFor();
  await form.getByLabel("Email").fill("x");
  await form.getByText("Enter an email address or a phone number.").waitFor({ state: "detached" });
  assert.equal(await count("select count(*) from contacts where workspace_id = $1", [ws.id]), 0, "nothing saved by refused submits");
  await form.getByLabel("Email").fill("not-an-email");
  await form.getByLabel("Job title").focus();
  await form.getByText("Enter a valid email address.").waitFor();
  await form.getByLabel("Email").fill(" Sam@Example.TEST ");
  // The company picker searches active companies the caller can see; archived ones are never offered.
  await form.getByRole("button", { name: "Company", exact: true }).click();
  const companySearch = page.getByRole("combobox", { name: "Company: search" });
  await page.getByRole("option", { name: "No company" }).waitFor();
  await companySearch.fill("north");
  await page.getByRole("option", { name: "Northfield Dental" }).waitFor();
  await page.getByRole("option", { name: "No company" }).waitFor({ state: "detached" });
  assert.equal(await page.getByRole("option").count(), 2, "both Northwind and Northfield");
  await companySearch.fill("gone");
  await page.getByText("No active company matches.").waitFor();
  await companySearch.fill("northwind");
  await page.getByRole("option", { name: "Northfield Dental" }).waitFor({ state: "detached" });
  await page.getByRole("option", { name: "Northwind Traders" }).click();
  assert.equal(await chosen(form, "Company"), "Northwind Traders");
  await form.getByLabel("First name").fill(`Sam ${xss}`);
  await form.getByLabel("Job title").fill(`Head of Ops ${xss}`);
  await form.getByLabel("Phone", { exact: true }).fill("020 7946 0018");
  await snap(page, "contact-form-1440");
  await form.getByRole("button", { name: "Create contact" }).click();
  await page.getByText("Contact created.").waitFor();
  assert.equal(await page.getByRole("heading", { level: 1 }).textContent(), `Sam ${xss} Okafor`, "markup shows as text");
  await page.getByRole("link", { name: "Sam@Example.TEST" }).waitFor();
  assert.equal(await page.getByRole("link", { name: "Sam@Example.TEST" }).getAttribute("href"), "mailto:Sam@Example.TEST");
  await page.getByText("+44 20 7946 0018").waitFor();
  assert.equal(
    await page.getByRole("link", { name: "Northwind Traders" }).first().getAttribute("href"),
    `/w/${ws.id}/companies/${northwind}`,
  );
  const { rows: [sam] } = await admin.query("select id, phone, normalized_email, company_id from contacts where workspace_id = $1", [ws.id]);
  assert.deepEqual([sam.phone, sam.normalized_email, sam.company_id], ["+442079460018", "sam@example.test", northwind]);
  await noOverflow(page, "contact detail", "contact-detail");

  // AC-CUS-008 in the form: the same address in another case is refused on the email field, naming nobody.
  await page.goto(base);
  await page.getByRole("button", { name: "New contact" }).first().click();
  const second = page.getByRole("dialog", { name: "New contact" });
  await second.getByLabel("First name").fill("Copy");
  await second.getByLabel("Last name").fill("Copy");
  await second.getByLabel("Email").fill("sam@example.test");
  await second.getByRole("button", { name: "Create contact" }).click();
  await second.getByText("Another active contact already uses this email address.").first().waitFor();
  assert.equal(await second.getByLabel("Email").getAttribute("aria-invalid"), "true");
  // W8: the conflict itself names nobody. The duplicate-hint panel may still name Sam, because this Owner
  // can see him (REQ-CUS-006); a member who cannot see the other contact gets no name at all (duplicate-hints-browser).
  for (const message of await second.getByText("Another active contact already uses this email address.").all()) {
    assert.ok(!(await message.textContent()).includes("Okafor"), "the conflict names nobody");
  }
  assert.ok(!(await second.getByRole("alert").allTextContents()).join(" ").includes("Okafor"), "no alert names anyone");
  await second.locator("#contact-duplicates").getByRole("link", { name: /Okafor/ }).waitFor();
  await second.getByLabel("Email").fill("copy@example.test");
  await second.getByRole("button", { name: "Create contact" }).click();
  await page.getByText("Contact created.").waitFor();

  // The list: company column, archived company badge, restricted company for the Rep, long values wrap.
  const longEmail = `m.bellini@${"verylongcustomerdomainname".repeat(3)}.example.test`;
  await admin.query(
    `insert into contacts (workspace_id, first_name, last_name, email, company_id, owner_membership_id)
     values ($1, 'Lena', 'Vogt', 'lena@gone.test', $2, $3), ($1, 'Marco', 'Bellini', $4, $5, $6)`,
    [ws.id, gone, ownerId, longEmail, northwind, repId],
  );
  await page.goto(base);
  await page.getByRole("link", { name: "Lena Vogt" }).waitFor();
  const lenaRow = page.getByRole("row", { name: /Lena Vogt/ });
  await lenaRow.getByText("Gone Logistics").waitFor();
  await lenaRow.getByText("Archived").waitFor();
  await page.getByText(`Head of Ops ${xss}`).first().waitFor();
  await page.getByText("Showing 1–4 of 4").waitFor();
  await noOverflow(page, "contacts list", "contacts-list");
  await page.setViewportSize({ width: 320, height: 800 });
  await page.getByRole("list", { name: "Contacts" }).waitFor();
  assert.equal(await page.getByRole("region", { name: "Contacts" }).isVisible(), false, "stacked rows below 768 px");
  await page.setViewportSize({ width: 1440, height: 900 });

  // AC-CUS-013: Marco is the Rep's, linked to the Owner's company, which the Rep cannot see.
  await repPage.goto(base);
  await repPage.getByRole("link", { name: "Marco Bellini" }).click();
  await repPage.getByRole("heading", { name: "Marco Bellini" }).waitFor();
  assert.ok((await repPage.getByText("Restricted company").count()) >= 1);
  assert.equal(await repPage.getByRole("link", { name: "Northwind Traders" }).count(), 0, "no name and no link");
  assert.ok(!(await repPage.content()).includes(northwind), "the company's ID is not in the page");
  assert.equal(await repPage.getByRole("button", { name: /^More actions/ }).count(), 0, "Reps cannot reassign or archive");
  await noOverflow(repPage, "contact detail with a long email");

  // Company filter in the URL; the company's own page lists its visible contacts with no count (AC-CUS-014).
  await page.goto(base);
  await page.getByRole("button", { name: "Company", exact: true }).click();
  await page.getByRole("combobox", { name: "Company: search" }).fill("northwind");
  await page.getByRole("option", { name: "Northwind Traders" }).click();
  await page.waitForURL(new RegExp(`companyId=${northwind}`));
  await page.getByText("Showing 1–2 of 2").waitFor();
  await page.reload();
  // A pasted URL carries only the ID; the filter loads and shows the company's name.
  await page.getByRole("button", { name: "Company", exact: true }).getByText("Northwind Traders").waitFor();
  await page.goto(`${web.origin}/w/${ws.id}/companies/${northwind}`);
  const section = page.getByRole("region", { name: "Contacts" });
  await section.getByRole("link", { name: `Sam ${xss} Okafor` }).waitFor();
  await section.getByRole("link", { name: "Marco Bellini" }).waitFor();
  assert.doesNotMatch(await section.textContent(), /\b2\b/, "no count appears");
  // "New contact" here pre-selects the company.
  await section.getByRole("button", { name: "New contact" }).click();
  const fromCompany = page.getByRole("dialog", { name: "New contact" });
  assert.equal(await chosen(fromCompany, "Company"), "Northwind Traders");
  await fromCompany.getByLabel("First name").fill("Ana");
  await fromCompany.getByLabel("Last name").fill("Lima");
  await fromCompany.getByLabel("Email").fill("ana@northwind.test");
  await fromCompany.getByRole("button", { name: "Create contact" }).click();
  await page.getByText("Contact created.").waitFor();
  await section.getByRole("link", { name: "Ana Lima" }).waitFor();
  // The Rep sees the company's page only for companies they can see; theirs shows only their contacts.
  const repCompany = await company("Rae Holdings", repId);
  await admin.query(
    "insert into contacts (workspace_id, first_name, company_id, owner_membership_id) values ($1, 'Visible', $2, $3), ($1, 'Hidden', $2, $4)",
    [ws.id, repCompany, repId, ownerId],
  );
  await repPage.goto(`${web.origin}/w/${ws.id}/companies/${repCompany}`);
  const repSection = repPage.getByRole("region", { name: "Contacts" });
  await repSection.getByRole("link", { name: "Visible" }).waitFor();
  assert.equal(await repSection.getByText("Hidden").count(), 0);

  // Archive from the row menu; the email is then free. Restoring after it was reused fails in place (AC-CUS-021).
  await page.goto(base);
  await page.getByRole("button", { name: `Actions for Sam ${xss} Okafor` }).click();
  await page.getByRole("menuitem", { name: "Archive…" }).click();
  const confirm = page.getByRole("alertdialog", { name: `Archive Sam ${xss} Okafor?` });
  await confirm.getByText("their email address can then be used by another contact", { exact: false }).waitFor();
  await confirm.getByRole("button", { name: "Archive contact" }).click();
  await page.getByText("Contact archived.").waitFor();
  await page.getByRole("link", { name: `Sam ${xss} Okafor` }).waitFor({ state: "detached" });
  await admin.query(
    "insert into contacts (workspace_id, first_name, email, owner_membership_id) values ($1, 'Reuser', 'SAM@example.test', $2)",
    [ws.id, ownerId],
  );
  await page.goto(`${base}/${sam.id}`);
  await page.getByText("This contact is archived.").waitFor();
  await page.getByRole("button", { name: "Restore contact" }).click();
  const restoreDialog = page.getByRole("dialog", { name: `Restore Sam ${xss} Okafor?` });
  await restoreDialog.getByRole("button", { name: "Restore contact" }).click();
  await restoreDialog.getByText("Another active contact already uses this email address.", { exact: false }).waitFor();
  assert.ok(!(await restoreDialog.textContent()).includes("Reuser"), "the conflict names nobody");
  await snap(page, "contact-restore-conflict-1440");
  await restoreDialog.getByRole("button", { name: "Cancel" }).click();
  await page.getByText("This contact is archived.").waitFor();

  assert.deepEqual(dialogs, [], "no script ran from any name");
  assert.deepEqual(errors, [], "no page errors");
});
