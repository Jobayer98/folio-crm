import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { startStack } from "./stack.mjs";
import { focusWithin, hasFocus, settled } from "./ui-ready.mjs";
import { startWeb } from "./web-server.mjs";
import { chosenIn, optionsOf, pick } from "./controls.mjs";
import { freePort } from "./free-port.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const widths = [320, 375, 768, 1024, 1440];
const xss = "<img src=x onerror=alert(1)>";

// TC-CUS-007 Browser: the companies list and detail in Chromium at 320–1440 px. Covers AC-CUS-006 (a website
// renders as a link with rel="noopener noreferrer"), AC-CUS-028 (a 200-character name never scrolls the page
// sideways and is reachable in full on the detail view), the empty states, filters in the URL, create, archive and
// restore through their dialogs, and names with markup rendered as text (the C01 side of AC-CUS-026).
test("TC-CUS-007 companies list and detail in Chromium", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_companies_ui_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const web = await startWeb(new URL(await app.getUrl()).port);
  cleanup.push(() => web.close());
  process.env.WEB_ORIGIN = web.origin;

  const owner = await user("Sam Lee");
  const rep = await user("Rae Rep");
  const ws = await workspace("Northwind Studio", [{ user: owner, role: "OWNER" }, { user: rep, role: "REP" }]);
  const [ownerId] = ws.memberships;
  await admin.query("update workspaces set default_phone_region = 'GB' where id = $1", [ws.id]);
  const base = `${web.origin}/w/${ws.id}/companies`;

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

  // Empty states: the Rep sees "No companies yet" with New company (every role may create).
  const repPage = await open(rep);
  await repPage.goto(base);
  await repPage.getByRole("heading", { name: "No companies yet" }).waitFor();
  // Wait for the second button to render before counting: under full-suite load the count ran before it.
  await repPage.getByRole("button", { name: "New company" }).nth(1).waitFor();
  assert.equal(await repPage.getByRole("button", { name: "New company" }).count(), 2, "header and empty state");
  assert.equal(await repPage.getByLabel("Owner").count(), 0, "Reps get no owner filter");
  await repPage.getByRole("button", { name: "Archived" }).click();
  await repPage.getByRole("heading", { name: "No archived companies" }).waitFor();
  assert.match(repPage.url(), /status=archived/, "filters live in the URL");

  // Create through the dialog: field errors first, then success with a phone read in the workspace's region.
  const page = await open(owner);
  await page.goto(base);
  await page.getByRole("heading", { name: "No companies yet" }).waitFor();
  await page.getByRole("button", { name: "New company" }).first().click();
  const form = page.getByRole("dialog", { name: "New company" });
  // The required field is marked, and each field is checked when the user leaves it (not only on submit).
  await form.getByText("Fields marked * are required.").waitFor();
  // D56: the required marker is a red * drawn by CSS; the accessible name stays "Name"; optional fields have none.
  const marker = (id) =>
    page.evaluate((field) => {
      const after = getComputedStyle(document.querySelector(`label[for="${field}"]`), "::after");
      return { content: after.content, color: after.color };
    }, id);
  const nameMarker = await marker("company-name");
  assert.match(nameMarker.content, /\*/);
  const danger = await page.evaluate(() => {
    const probe = document.createElement("span");
    probe.style.color = "var(--danger)";
    document.body.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  });
  assert.equal(nameMarker.color, danger, "the marker uses the danger colour");
  assert.equal((await marker("company-domain")).content, "none");
  await form.getByRole("textbox", { name: "Name", exact: true }).waitFor();
  // A click that moves focus out of the empty Name field still lands on the control clicked, although leaving Name
  // shows an error that pushes the form down (afterGesture).
  await form.getByLabel("Name").focus();
  await form.getByRole("button", { name: "Phone country" }).click();
  await page.getByRole("combobox", { name: "Phone country: search" }).waitFor();
  await form.getByText("Enter a company name.").waitFor();
  await page.keyboard.press("Escape");
  await form.getByLabel("Name").focus();
  await form.getByLabel("Domain").focus();
  await form.getByText("Enter a company name.").waitFor();
  await form.getByLabel("Domain").fill("https://bad");
  await form.getByLabel("Website").focus();
  await form.getByText("Enter a domain such as example.com, without https:// or a path.").waitFor();
  // An error under one field of a row never moves the field beside it: both inputs stay top-aligned.
  await form.getByLabel("Website").fill("not-a-url");
  await form.getByLabel("Industry").focus();
  await form.getByText("Enter a web address starting with http:// or https://.").waitFor();
  const [domainBox, websiteBox] = await Promise.all([form.getByLabel("Domain").boundingBox(), form.getByLabel("Website").boundingBox()]);
  assert.ok(Math.abs(domainBox.y - websiteBox.y) < 1, `inputs in one row are aligned (${domainBox.y} vs ${websiteBox.y})`);
  await snap(page, "company-form-errors-1440");
  await form.getByLabel("Website").fill("");
  await form.getByLabel("Domain").fill("");
  // Searchable country picker: shows calling codes, filters as you type, fits a 320 px screen.
  await page.setViewportSize({ width: 320, height: 640 });
  await form.getByRole("button", { name: "Phone country" }).click();
  const search = page.getByRole("combobox", { name: "Phone country: search" });
  await search.fill("+49");
  await page.getByRole("option", { name: "Germany +49" }).waitFor();
  assert.equal(await page.getByRole("option").count(), 1);
  await search.fill("united k");
  await snap(page, "phone-country-picker-320");
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow <= 0, `picker overflows by ${overflow}px at 320 px`);
  await search.press("Enter");
  assert.match(await form.getByRole("button", { name: "Phone country" }).textContent(), /United Kingdom\s*\+44/);
  await page.setViewportSize({ width: 1440, height: 900 });
  await form.getByLabel("Website").fill("javascript:alert(1)");
  await form.getByRole("button", { name: "Create company" }).click();
  await form.getByText("Enter a company name.").waitFor();
  await form.getByText("Enter a web address starting with http:// or https://.").waitFor();
  const longName = `North Atlantic ${xss} ${"Building Materials ".repeat(9)}`.slice(0, 200).trim();
  await form.getByLabel("Name").fill(longName);
  await form.getByLabel("Website").fill("https://northwind.example/about");
  await form.getByLabel("Phone", { exact: true }).fill("020 7946 0018");
  await form.getByLabel("Address").fill("Unit 4, Riverside Park\nLeeds");
  await form.getByRole("button", { name: "Create company" }).click();
  await page.getByText("Company created.").waitFor();
  const heading = page.getByRole("heading", { level: 1 });
  assert.equal(await heading.textContent(), longName, "AC-CUS-028: the full name is reachable on the detail view");
  const link = page.getByRole("link", { name: "https://northwind.example/about" });
  assert.equal(await link.getAttribute("rel"), "noopener noreferrer", "AC-CUS-006");
  assert.equal(await link.getAttribute("target"), "_blank");
  await page.getByText("+44 20 7946 0018").waitFor();
  const { rows: [stored] } = await admin.query("select phone, owner_membership_id from companies where workspace_id = $1", [ws.id]);
  assert.deepEqual([stored.phone, stored.owner_membership_id], ["+442079460018", ownerId]);
  await noOverflow(page, "company detail", "company-detail");

  // AC-CUS-028 on the list: a 200-character name wraps; the page never scrolls sideways at 320 px.
  for (const name of ["Brightside Bakery", "Kestrel Interiors", `Acme ${xss}`]) {
    await admin.query("insert into companies (workspace_id, name, owner_membership_id) values ($1, $2, $3)", [ws.id, name, ownerId]);
  }
  await page.goto(base);
  await page.getByRole("link", { name: "Brightside Bakery" }).first().waitFor();
  await page.getByText(`Acme ${xss}`).first().waitFor();
  await noOverflow(page, "companies list", "companies-list");
  await page.setViewportSize({ width: 320, height: 800 });
  await page.getByRole("list", { name: "Companies" }).waitFor();
  assert.equal(await page.getByRole("region", { name: "Companies" }).isVisible(), false, "stacked rows below 768 px (D53)");
  await page.setViewportSize({ width: 1440, height: 900 });

  // Long lists (owner reports): the whole page scrolls; the column headers stay pinned just below the app header;
  // dialogs sit above them; the bar below shows "Showing 1–20 of N", rows per page (20 / 30 / 50) and numbered pages.
  for (let index = 0; index < 41; index += 1) {
    await admin.query("insert into companies (workspace_id, name, owner_membership_id) values ($1, $2, $3)", [ws.id, `Zeta ${String(index).padStart(2, "0")}`, ownerId]);
  }
  await page.goto(base);
  const total = Number((await admin.query("select count(*) from companies where workspace_id = $1 and archived_at is null", [ws.id])).rows[0].count);
  await page.getByText(`Showing 1–20 of ${total}`).waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollHeight > innerHeight + 100), "the page itself scrolls");
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const headerCell = await page.getByRole("columnheader", { name: "Owner" }).boundingBox();
  const appHeader = await page.locator("header").first().boundingBox();
  assert.ok(Math.abs(headerCell.y - (appHeader.y + appHeader.height)) < 2, `column headers pinned below the app header (${headerCell.y})`);
  assert.ok(await page.getByRole("button", { name: /^Account:/ }).isVisible(), "the app header stays visible");
  // What the user sees while scrolled: a viewport capture (a full-page capture redraws sticky parts mid-page).
  if (shots) await page.screenshot({ path: join(shots, "companies-scrolled-1440.png") });
  // The pinned headers never paint over a dialog (layer utilities, D55 follow-up).
  await page.getByRole("button", { name: "New company" }).first().click();
  const above = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest("[role=dialog], th")?.tagName ?? "", {
    x: headerCell.x + 20,
    y: headerCell.y + headerCell.height / 2,
  });
  assert.notEqual(above, "TH", "the dialog or its overlay is above the pinned header");
  // An untouched form closes at once.
  await page.keyboard.press("Escape");
  const draft = page.getByRole("dialog", { name: "New company" });
  await draft.waitFor({ state: "detached" });
  // Typed input is not thrown away by Escape, a click outside or the close button without asking.
  await page.getByRole("button", { name: "New company" }).first().click();
  const draftName = draft.getByLabel("Name");
  await draftName.fill("Half-typed company");
  const ask = page.getByRole("alertdialog", { name: "Discard your changes?" });
  for (const dismiss of [
    () => page.keyboard.press("Escape"),
    () => page.mouse.click(5, 5),
    () => draft.getByRole("button", { name: "Close", exact: true }).click(),
  ]) {
    // The form listens for a click outside only once it has finished opening, or taken over from the question.
    await settled(draft);
    await dismiss();
    await ask.getByRole("button", { name: "Keep editing" }).click();
    await ask.waitFor({ state: "detached" });
    assert.equal(await draftName.inputValue(), "Half-typed company");
  }
  // Escape on the question keeps the form too (once the question has focus, as it does for a person).
  await page.keyboard.press("Escape");
  await ask.waitFor();
  assert.equal(await focusWithin(ask), true, "the question takes focus");
  await page.keyboard.press("Escape");
  await ask.waitFor({ state: "detached" });
  // Asked again in the instant the last question went, which still has to give its focus back.
  await settled(draft);
  await page.keyboard.press("Escape");
  await ask.waitFor();
  assert.equal(await focusWithin(ask), true);
  const first = await ask.elementHandle();
  await first.evaluate((node) => {
    new MutationObserver((_, observer) => {
      if (node.isConnected) return;
      observer.disconnect();
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    }).observe(document.body, { childList: true, subtree: true });
  });
  await ask.getByRole("button", { name: "Keep editing" }).click();
  await page.waitForFunction((old) => !old.isConnected, first);
  await ask.waitFor();
  await settled(ask);
  assert.equal(await focusWithin(ask), true, "the question keeps the focus when it is asked again at once");
  await page.keyboard.press("Escape");
  await ask.waitFor({ state: "detached" });
  assert.equal(await draftName.inputValue(), "Half-typed company");
  await page.keyboard.press("Escape");
  await ask.getByRole("button", { name: "Discard changes" }).click();
  await draft.waitFor({ state: "detached" });
  // The next form starts empty. Cancel is a deliberate choice, so it does not ask.
  await page.getByRole("button", { name: "New company" }).first().click();
  assert.equal(await draftName.inputValue(), "");
  await draftName.fill("Cancelled company");
  await draft.getByRole("button", { name: "Cancel" }).click();
  await draft.waitFor({ state: "detached" });
  assert.equal(await ask.count(), 0);
  assert.deepEqual(await optionsOf(page, page.getByLabel("Rows per page")), ["20", "30", "50"]);
  const pages = page.getByRole("navigation", { name: "Company pages" });
  await pages.getByRole("button", { name: "Page 2" }).click();
  await page.waitForURL(/page=2/);
  await page.getByText(`Showing 21–40 of ${total}`).waitFor();
  assert.equal(await pages.getByRole("button", { name: "Page 2" }).getAttribute("aria-current"), "page");
  await pick(page, page.getByLabel("Rows per page"), "30");
  await page.waitForURL(/limit=30/);
  assert.ok(!page.url().includes("page="), "changing the page size starts at page 1");
  await page.getByText(`Showing 1–30 of ${total}`).waitFor();
  await page.goto(`${base}?limit=25&page=999`);
  // Past the end, the list loads an empty page and then replaces the URL with the last page (3 of 45 at the 20
  // fallback size): two requests and a navigation, so this step gets a longer wait than one action.
  await page.waitForURL(/[?&]page=3(&|$)/, { timeout: 60_000 });
  await page.getByText(new RegExp(`^Showing [0-9]+–${total} of ${total}$`)).waitFor();
  assert.equal(await chosenIn(page.getByLabel("Rows per page")), "20", "only 20, 30 or 50; others fall back to 20");
  // Companies cannot be deleted through the app role; the fixture removes its own rows with the migration role.
  await admin.query("delete from audit_logs where entity_id in (select id from companies where name like 'Zeta %')");
  await admin.query("delete from companies where name like 'Zeta %'");
  await page.goto(base);

  // Search in the URL; sort by name descending through the column header.
  await page.getByLabel("Search companies").fill("kestrel");
  await page.waitForURL(/q=kestrel/);
  await page.getByRole("link", { name: "Kestrel Interiors" }).waitFor();
  // The previous page stays visible while the search runs (keepPreviousData); wait until it is replaced.
  await page.getByRole("link", { name: "Brightside Bakery" }).waitFor({ state: "detached" });
  await page.getByRole("button", { name: "Clear filters" }).click();
  await page.getByRole("button", { name: "Name" }).click();
  await page.waitForURL(/direction=desc/);

  // Archive from the row menu: confirmation names the effect; the company leaves the default list.
  await page.getByRole("button", { name: "Actions for Kestrel Interiors" }).click();
  await page.getByRole("menuitem", { name: "Archive…" }).click();
  const confirm = page.getByRole("alertdialog", { name: "Archive Kestrel Interiors?" });
  await confirm.getByText("Its contacts stay linked", { exact: false }).waitFor();
  await confirm.getByRole("button", { name: "Archive company" }).click();
  await page.getByText("Company archived.").waitFor();
  await page.getByRole("link", { name: "Kestrel Interiors" }).waitFor({ state: "detached" });
  await page.getByRole("button", { name: "Archived" }).click();
  await page.getByRole("link", { name: "Kestrel Interiors" }).first().click();
  await page.getByText("This company is archived.").waitFor();
  const restore = page.getByRole("button", { name: "Restore company" });
  await restore.click();
  const asked = page.getByRole("dialog", { name: "Restore Kestrel Interiors?" });
  assert.equal(await hasFocus(asked.getByRole("button", { name: "Cancel" })), true, "Cancel is the safe default");
  await page.keyboard.press("Enter");
  await asked.waitFor({ state: "detached" });
  assert.equal(await hasFocus(restore), true, "focus returns to the button that asked");
  await restore.click();
  await page.getByRole("dialog", { name: "Restore Kestrel Interiors?" }).getByRole("button", { name: "Restore company" }).click();
  await page.getByText("Company restored.").waitFor();
  await page.getByText("This company is archived.").waitFor({ state: "detached" });

  // The Rep cannot open another member's company: it looks missing.
  const { rows: [hidden] } = await admin.query("select id from companies where name = 'Brightside Bakery'");
  await repPage.goto(`${base}/${hidden.id}`);
  await repPage.getByRole("heading", { name: "Company not found" }).waitFor();
  // A malformed ID reads like a missing record, and an address with no page has its own way back.
  await repPage.goto(`${base}/not-a-company`);
  await repPage.getByRole("heading", { name: "Company not found" }).waitFor();
  await repPage.goto(`${web.origin}/no-such-page`);
  await repPage.getByRole("heading", { name: "Page not found" }).waitFor();
  assert.equal(await repPage.getByRole("link", { name: "Go to Folio CRM" }).getAttribute("href"), "/login");

  // Touch devices (review #3): on a phone with touch and mobile emulation, a tap opens the picker, the search works
  // with the on-screen keyboard's input, and tapping an option selects it and closes the popover.
  const phone = await browser.newContext({
    viewport: { width: 375, height: 667 },
    hasTouch: true,
    isMobile: true,
    locale: "en-GB",
    reducedMotion: "reduce",
  });
  await phone.addCookies([
    { name: "folio_access", value: owner.cookie.split("=")[1], url: web.origin, httpOnly: true, sameSite: "Lax" },
  ]);
  const touch = await phone.newPage();
  touch.on("pageerror", (error) => errors.push(error.message));
  await touch.goto(base);
  await touch.getByRole("button", { name: "New company" }).first().tap();
  const touchForm = touch.getByRole("dialog", { name: "New company" });
  // The empty Name field has focus, so leaving it shows "Enter a company name." That message must not move the
  // button being tapped before the tap completes (afterGesture): one tap opens the picker.
  await touchForm.getByLabel("Name").focus();
  await touchForm.getByRole("button", { name: "Phone country" }).tap();
  await touch.getByRole("combobox", { name: "Phone country: search" }).fill("bangla");
  await touch.getByRole("option", { name: "Bangladesh +880" }).tap();
  await touch.getByRole("listbox").waitFor({ state: "detached" });
  assert.match(await touchForm.getByRole("button", { name: "Phone country" }).textContent(), /Bangladesh\s*\+880/);
  await touchForm.getByLabel("Name").fill("Tap Test Ltd");
  await touchForm.getByLabel("Phone", { exact: true }).fill("01712 345678");
  await touchForm.getByRole("button", { name: "Create company" }).tap();
  await touch.getByText("Company created.").waitFor();
  const { rows: [tapped] } = await admin.query("select phone from companies where name = 'Tap Test Ltd'");
  assert.equal(tapped.phone, "+8801712345678", "the tapped country was used for the number");
  await phone.close();

  assert.deepEqual(dialogs, [], "no script ran from any name");
  assert.deepEqual(errors, [], "no page errors");
});
