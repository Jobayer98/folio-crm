import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { choose, chosen } from "./combobox.mjs";
import { chosenIn, onOption, optionsOf, pick } from "./controls.mjs";
import { client, startStack } from "./stack.mjs";
import { hasFocus } from "./ui-ready.mjs";
import { startWeb } from "./web-server.mjs";
import { freePort } from "./free-port.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const widths = [320, 375, 768, 1024, 1440];
const xss = "<img src=x onerror=alert(1)>";
const leaf = (field, operator, value) => ({ field, operator, value });

// TC-ANL-008 Browser: the filter builder on every list. Building conditions and a nested group, field errors, quick
// filters carried over, the filter in the address (Back, reload, sharing: AC-ANL-013), broken links, loading and
// failure, the limits, keyboard use, and no sideways scroll from 320 to 1440 px.
test("TC-ANL-008 the filter builder in Chromium", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_filter_ui_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());

  const owner = await user("Sam Lee");
  const rep = await user("Rae Rep");
  const ws = await workspace("Northwind Studio", [{ user: owner, role: "OWNER" }, { user: rep, role: "REP" }]);
  const [ownerId, repId] = ws.memberships;
  const insert = async (table, values) => {
    const keys = Object.keys(values);
    const { rows: [row] } = await admin.query(
      `insert into ${table} (${keys.join(", ")}) values (${keys.map((_, i) => `$${i + 1}`).join(", ")}) returning id`,
      Object.values(values),
    );
    return row.id;
  };
  const lead = (last, values) => insert("leads", { workspace_id: ws.id, last_name: last, email: `${last.toLowerCase()}@example.test`, owner_membership_id: ownerId, ...values });
  await lead("Adams", { status: "NEW", source: "WEBSITE", owner_membership_id: repId, created_at: "2026-01-05T12:00:00Z" });
  await lead("Brown", { status: "CONTACTED", source: "PHONE", created_at: "2026-02-05T12:00:00Z" });
  await lead("Clark", { status: "QUALIFIED", source: "WEBSITE", created_at: "2026-03-05T12:00:00Z" });
  await lead("Davis", { status: "NEW", owner_membership_id: null, created_at: "2026-04-05T12:00:00Z", company_name: xss });

  const acme = await insert("companies", { workspace_id: ws.id, name: "Acme", owner_membership_id: ownerId, industry: "Retail" });
  const zenith = await insert("companies", { workspace_id: ws.id, name: "Zenith", owner_membership_id: repId });
  const contact = (last, company) => insert("contacts", { workspace_id: ws.id, last_name: last, email: `${last.toLowerCase()}@example.test`, owner_membership_id: repId, company_id: company });
  await contact("Evans", acme);
  await contact("Frost", zenith);
  await contact("Grant", null);

  const made = await call("POST", "/api/v1/workspaces/{workspaceId}/pipelines", {
    path: `/api/v1/workspaces/${ws.id}/pipelines`,
    as: owner,
    body: {
      name: "New business",
      stages: [
        { name: "New", category: "OPEN", probability: 10 },
        { name: "Proposal", category: "OPEN", probability: 50 },
        { name: "Won", category: "WON", probability: 100 },
        { name: "Lost", category: "LOST", probability: 0 },
      ],
    },
  });
  assert.equal(made.status, 201);
  const pipeline = made.body.data;
  const deal = (title, amount, stage, values = {}) =>
    insert("deals", { workspace_id: ws.id, pipeline_id: pipeline.id, stage_id: pipeline.stages[stage].id, title, amount, owner_membership_id: ownerId, sort_order: Math.round(Number(amount)), ...values });
  await deal("Small site", "900.00", 0);
  await deal("Big shop", "5000.50", 1);
  await deal("Exact fit", "1500.00", 1);

  const web = await startWeb(new URL(await app.getUrl()).port);
  cleanup.push(() => web.close());
  process.env.WEB_ORIGIN = web.origin;
  const browser = await chromium.launch();
  cleanup.push(() => browser.close());
  const errors = [];
  async function open(who) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "en-GB", reducedMotion: "reduce" });
    await context.addCookies([{ name: "folio_access", value: who.cookie.split("=")[1], url: web.origin, httpOnly: true, sameSite: "Lax" }]);
    const page = await context.newPage();
    page.on("dialog", (dialog) => {
      errors.push(`dialog: ${dialog.message()}`);
      void dialog.dismiss();
    });
    page.on("pageerror", (error) => errors.push(error.message));
    return page;
  }
  const snap = async (page, name) => {
    if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
  };
  const at = (list, filter) => `${web.origin}/w/${ws.id}/${list}${filter ? `?filter=${encodeURIComponent(typeof filter === "string" ? filter : JSON.stringify(filter))}` : ""}`;
  const inUrl = (page) => JSON.parse(new URL(page.url()).searchParams.get("filter") ?? "null");
  /** The records the table shows, once it has settled on exactly these. */
  async function shows(page, region, ...names) {
    const links = page.getByRole("region", { name: region, exact: true }).locator("tbody a.record-link");
    await page.waitForFunction(
      ({ label, wanted }) => {
        const section = document.querySelector(`section[aria-label="${label}"]`);
        const texts = [...(section?.querySelectorAll("tbody a.record-link") ?? [])].map((link) => link.textContent);
        return section && !section.hasAttribute("aria-busy") && JSON.stringify(texts.sort()) === JSON.stringify(wanted);
      },
      { label: region, wanted: [...names].sort() },
      { timeout: 10000 },
    ).catch(async () => assert.deepEqual((await links.allTextContents()).sort(), [...names].sort()));
  }
  const dialogOf = async (page, noun, button = "Add filter") => {
    await page.getByRole("button", { name: button, exact: true }).click();
    const dialog = page.getByRole("dialog", { name: `Filter ${noun}` });
    await dialog.getByRole("button", { name: "Add condition" }).first().waitFor();
    return dialog;
  };
  const apply = (dialog) => dialog.getByRole("button", { name: "Apply filters" }).click();

  const page = await open(owner);

  await t.test("conditions and a nested group, with errors until they are complete", async () => {
    await page.goto(at("leads"));
    await shows(page, "Leads", "Adams", "Brown", "Clark", "Davis");
    const dialog = await dialogOf(page, "leads");
    assert.deepEqual(await optionsOf(page, dialog.getByLabel("Field 1", { exact: true })), [
      "Status", "Source", "First name", "Last name", "Company name", "Email", "Phone", "Owner", "Created", "Last updated", "Tags",
    ]);
    // An empty value is refused beside its row, and focus goes there.
    await apply(dialog);
    await dialog.getByText("Choose a value from the list.").waitFor();
    assert.equal(await dialog.getByLabel("Value 1", { exact: true }).getAttribute("aria-invalid"), "true");
    assert.equal(await page.evaluate(() => document.activeElement?.id.endsWith("-value")), true);
    assert.equal(inUrl(page), null, "nothing is applied");

    await pick(page, dialog.getByLabel("Field 1", { exact: true }), "Created");
    assert.deepEqual(await optionsOf(page, dialog.getByLabel("Condition 1", { exact: true })), ["on or after", "on or before"]);
    await dialog.getByLabel("Value 1", { exact: true }).fill("2026-02-30");
    await apply(dialog);
    await dialog.getByText("Enter a date.").waitFor();
    await dialog.getByLabel("Value 1", { exact: true }).fill("2026-01-31");
    assert.equal(await dialog.getByText("Enter a date.").count(), 0, "the error goes once the value changes");

    await dialog.getByRole("button", { name: "Add group" }).click();
    const inner = dialog.getByRole("group", { name: "Group 1", exact: true });
    assert.equal(await page.evaluate(() => document.activeElement?.id.endsWith("-field")), true, "focus goes to the new row");
    assert.equal(await inner.getByRole("button", { name: "Any" }).getAttribute("aria-pressed"), "true");
    await pick(page, inner.getByLabel("Condition 2", { exact: true }), "is any of");
    await choose(page, inner, "Value 2", "", "New");
    await choose(page, inner, "Value 2", "qual", /^Qualified/);
    await inner.getByRole("button", { name: "Add condition" }).click();
    await pick(page, inner.getByLabel("Field 3", { exact: true }), "Last name");
    await inner.getByLabel("Value 3", { exact: true }).fill("CLARK");
    await snap(page, "filter-leads-1440");
    await apply(dialog);
    await dialog.waitFor({ state: "detached" });
    await shows(page, "Leads", "Clark", "Davis");
    assert.deepEqual(inUrl(page), {
      op: "and",
      children: [leaf("createdAt", "gte", "2026-01-31"), { op: "or", children: [leaf("status", "in", ["NEW", "QUALIFIED"]), leaf("lastName", "contains", "CLARK")] }],
    });
    await page.getByRole("button", { name: "Filters (3)" }).waitFor();
    assert.equal(await page.getByLabel("Source").count(), 0, "the quick filters step aside");

    // The search narrows the filter; sorting and reloading keep it; Back undoes it.
    await page.getByLabel("Search leads").fill("davis");
    await shows(page, "Leads", "Davis");
    await page.getByLabel("Search leads").fill("");
    await shows(page, "Leads", "Clark", "Davis");
    await page.getByRole("button", { name: "Lead", exact: true }).click();
    await page.waitForURL(/sort=name/);
    await shows(page, "Leads", "Clark", "Davis");
    await page.reload();
    await shows(page, "Leads", "Clark", "Davis");
    const again = await dialogOf(page, "leads", "Filters (3)");
    assert.equal(await again.getByLabel("Value 1", { exact: true }).inputValue(), "2026-01-31");
    assert.deepEqual(await again.getByRole("list", { name: "Value 2: chosen" }).getByRole("listitem").allTextContents(), ["New", "Qualified"]);
    await again.getByRole("button", { name: "Remove New" }).click();
    await again.getByRole("button", { name: "Remove condition 3" }).click();
    await apply(again);
    await shows(page, "Leads", "Clark");
    await page.goBack();
    await shows(page, "Leads", "Clark", "Davis");
    // Removing a group's last condition removes the group; Cancel keeps what is applied.
    const last = await dialogOf(page, "leads", "Filters (3)");
    await last.getByRole("button", { name: "Remove condition 3" }).click();
    await last.getByRole("button", { name: "Remove condition 2" }).click();
    assert.equal(await last.getByRole("group", { name: "Group 1" }).count(), 0);
    await last.getByRole("button", { name: "Cancel" }).click();
    await page.getByRole("button", { name: "Filters (3)" }).waitFor();
    await (await dialogOf(page, "leads", "Filters (3)")).getByRole("button", { name: "Clear" }).click();
    await shows(page, "Leads", "Adams", "Brown", "Clark", "Davis");
    assert.equal(inUrl(page), null);
  });

  await t.test("the builder starts from the quick filters, and markup is text", async () => {
    await page.goto(`${at("leads")}?status=NEW&owner=unassigned`);
    await shows(page, "Leads", "Davis");
    const dialog = await dialogOf(page, "leads");
    assert.equal(await chosenIn(dialog.getByLabel("Value 1", { exact: true })), "New");
    assert.equal(await chosenIn(dialog.getByLabel("Condition 2", { exact: true })), "is unassigned");
    assert.equal(await dialog.getByLabel("Value 2", { exact: true }).count(), 0);
    await pick(page, dialog.getByLabel("Field 1", { exact: true }), "Company name");
    await dialog.getByLabel("Value 1", { exact: true }).fill(xss);
    await apply(dialog);
    await shows(page, "Leads", "Davis");
    assert.equal(new URL(page.url()).searchParams.get("status"), null);
    assert.equal(new URL(page.url()).searchParams.get("owner"), null);

    await page.goto(at("leads", { op: "and", children: [leaf("lastName", "contains", "Nobody")] }));
    await page.getByRole("heading", { name: "No leads match these filters" }).waitFor();
    await page.getByRole("button", { name: "Clear filters" }).first().click();
    await shows(page, "Leads", "Adams", "Brown", "Clark", "Davis");
  });

  await t.test("AC-ANL-013: a shared link shows each member their own records", async () => {
    const shared = at("leads", { op: "or", children: [leaf("source", "eq", "WEBSITE"), leaf("owner", "eq", ownerId)] });
    await page.goto(shared);
    await shows(page, "Leads", "Adams", "Brown", "Clark");
    const other = await open(rep);
    await other.goto(shared);
    await shows(other, "Leads", "Adams");
    const dialog = await dialogOf(other, "leads", "Filters (2)");
    assert.equal(await chosenIn(dialog.getByLabel("Value 1", { exact: true })), "Website");
    assert.equal(await chosen(dialog, "Value 2"), "Another member", "the owner is kept, not named");
    await apply(dialog);
    await shows(other, "Leads", "Adams");
    assert.deepEqual(inUrl(other).children[1], leaf("owner", "eq", ownerId));

    // A company this member cannot see: no rows, and no name.
    await other.goto(at("contacts", { op: "and", children: [leaf("company", "eq", acme)] }));
    await other.getByRole("heading", { name: "No contacts match these filters" }).waitFor();
    const hidden = await dialogOf(other, "contacts", "Filters (1)");
    await hidden.getByRole("button", { name: "Value 1" }).getByText("Unavailable company").waitFor();
    assert.equal(await other.getByText("Acme").count(), 0);
    await other.context().close();
  });

  await t.test("contacts by several companies, companies by industry, deals by amount and stage", async () => {
    await page.goto(at("contacts"));
    await shows(page, "Contacts", "Evans", "Frost", "Grant");
    const contacts = await dialogOf(page, "contacts");
    await pick(page, contacts.getByLabel("Field 1", { exact: true }), "Company");
    await pick(page, contacts.getByLabel("Condition 1", { exact: true }), "is any of");
    await choose(page, contacts, "Value 1", "Acme", /Acme/);
    await choose(page, contacts, "Value 1", "Zen", /Zenith/);
    await apply(contacts);
    await shows(page, "Contacts", "Evans", "Frost");
    await page.reload();
    const named = await dialogOf(page, "contacts", "Filters (1)");
    await named.getByText("Acme", { exact: true }).waitFor();
    await pick(page, named.getByLabel("Condition 1", { exact: true }), "is not set");
    await apply(named);
    await shows(page, "Contacts", "Grant");

    await page.goto(at("companies"));
    const companies = await dialogOf(page, "companies");
    await pick(page, companies.getByLabel("Field 1", { exact: true }), "Industry");
    await companies.getByLabel("Value 1", { exact: true }).fill("retail");
    await page.keyboard.press("Enter");
    await shows(page, "Companies", "Acme");

    await page.goto(at("deals"));
    await shows(page, "Deals", "Big shop", "Exact fit", "Small site");
    const deals = await dialogOf(page, "deals");
    await pick(page, deals.getByLabel("Field 1", { exact: true }), "Amount");
    await deals.getByLabel("Value 1", { exact: true }).fill("1,500");
    await apply(deals);
    await deals.getByText("Enter an amount such as 1500 or 1500.50.").waitFor();
    await deals.getByLabel("Value 1", { exact: true }).fill("1500");
    await deals.getByRole("button", { name: "Add condition" }).click();
    await pick(page, deals.getByLabel("Field 2", { exact: true }), "Stage");
    await choose(page, deals, "Value 2", "prop", "Proposal");
    await apply(deals);
    await shows(page, "Deals", "Big shop", "Exact fit");
    await page.getByRole("button", { name: "Amount", exact: true }).click();
    await page.waitForURL(/sort=amount/);
    await shows(page, "Deals", "Big shop", "Exact fit");
  });

  await t.test("links whose filter cannot be used say so", async () => {
    const bad = ["{\"op\":\"and\"", "null", "5", { op: "and", children: [] }, { op: "and", children: [leaf("password_hash", "eq", "x")] }, { op: "and", children: [leaf("status", "eq", "NOPE")] }];
    for (const filter of bad) {
      await page.goto(at("leads", filter));
      await page.getByText("The filter in this link can't be used.").waitFor();
      assert.equal(await page.getByRole("button", { name: "Try again" }).count(), 0, "trying again cannot help");
    }
    const dialog = await dialogOf(page, "leads", "Filters (1)");
    await dialog.getByText("this starts a new one").waitFor();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await page.getByRole("button", { name: "Clear filter", exact: true }).click();
    await shows(page, "Leads", "Adams", "Brown", "Clark", "Davis");
  });

  await t.test("limits: 20 conditions, three levels, and a link that is too long", async () => {
    const twenty = { op: "and", children: Array.from({ length: 19 }, () => leaf("lastName", "isNull", false)) };
    await page.goto(at("leads", twenty));
    const dialog = await dialogOf(page, "leads", "Filters (19)");
    await dialog.getByRole("button", { name: "Add group" }).click();
    assert.equal(await dialog.getByRole("button", { name: "Add condition" }).last().isDisabled(), true);
    assert.equal(await dialog.getByRole("button", { name: "Add group" }).last().isDisabled(), true);
    await dialog.getByText("That is the most a filter can hold: 20 conditions.").waitFor();
    await dialog.getByRole("button", { name: "Remove condition 1", exact: true }).click();
    await dialog.getByRole("group", { name: "Group 1", exact: true }).getByRole("button", { name: "Add group" }).click();
    const deepest = dialog.getByRole("group", { name: "Group 1.1", exact: true });
    await deepest.waitFor();
    assert.equal(await deepest.getByRole("button", { name: "Add group" }).count(), 0);
    await dialog.getByRole("button", { name: "Remove group 1", exact: true }).click();
    assert.equal(await dialog.getByRole("group", { name: "Group 1", exact: true }).count(), 0);

    const ids = Array.from({ length: 100 }, () => randomUUID());
    await page.goto(at("leads", { op: "and", children: [leaf("owner", "in", ids), leaf("lastName", "contains", "x".repeat(100))] }));
    const long = await dialogOf(page, "leads", "Filters (2)");
    for (let n = 3; n <= 13; n += 1) {
      await long.getByRole("button", { name: "Add condition" }).click();
      await pick(page, long.getByLabel(`Field ${n}`, { exact: true }), "Last name");
      await long.getByLabel(`Value ${n}`, { exact: true }).fill("é".repeat(100));
    }
    await apply(long);
    await long.getByText("This filter is too long for a link. Use fewer values.").waitFor();
  });

  await t.test("loading and failure while the fields arrive", async () => {
    await page.goto(at("companies"));
    await shows(page, "Companies", "Acme", "Zenith");
    let release;
    const held = new Promise((resolve) => (release = resolve));
    await page.route("**/metadata/companies/fields", async (route) => {
      await held;
      await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { code: "UNAVAILABLE", message: "x", requestId: "req-fields" } }) });
    });
    await page.getByRole("button", { name: "Add filter" }).click();
    const dialog = page.getByRole("dialog", { name: "Filter companies" });
    await dialog.getByText("Loading the fields").waitFor();
    release();
    await dialog.getByText("Reference: req-fields").waitFor();
    await page.unroute("**/metadata/companies/fields");
    await dialog.getByRole("button", { name: "Try again" }).click();
    await dialog.getByLabel("Field 1", { exact: true }).waitFor();
    await dialog.getByRole("button", { name: "Cancel" }).click();
  });

  await t.test("the keyboard alone, and every width", async () => {
    const add = page.getByRole("button", { name: "Add filter" });
    await add.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Filter companies" });
    await dialog.getByLabel("Field 1", { exact: true }).focus();
    await page.keyboard.press("Enter");
    await onOption(page);
    await page.keyboard.type("Ow");
    await page.waitForFunction(() => document.activeElement?.textContent === "Owner");
    await page.keyboard.press("Enter");
    await page.getByRole("listbox").waitFor({ state: "detached" });
    const field = dialog.getByLabel("Field 1", { exact: true });
    assert.equal(await chosenIn(field), "Owner");
    assert.ok(await hasFocus(field), "a closed list gives the focus back");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    assert.ok(await hasFocus(dialog.getByLabel("Value 1", { exact: true })), "two tabs lead from the field to its value");
    await page.keyboard.press("Enter");
    await page.getByRole("combobox", { name: "Value 1: search" }).waitFor();
    await page.keyboard.type("Rae");
    await page.getByRole("option", { name: /Rae/ }).first().waitFor();
    await page.keyboard.press("Enter");
    assert.ok(await hasFocus(dialog.getByLabel("Value 1", { exact: true })), "a closed list gives the focus back");
    await dialog.getByRole("button", { name: "Apply filters" }).focus();
    await page.keyboard.press("Enter");
    await shows(page, "Companies", "Zenith");
    await page.waitForFunction(() => document.activeElement?.textContent?.includes("Filters (1)"), undefined, { timeout: 5000 });

    const nested = { op: "and", children: [leaf("status", "in", ["NEW", "CONTACTED", "QUALIFIED"]), { op: "or", children: [leaf("createdAt", "gte", "2026-01-01"), { op: "and", children: [leaf("owner", "eq", repId), leaf("lastName", "contains", "a")] }] }] };
    for (const width of widths) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto(at("leads", nested));
      await page.getByRole("button", { name: "Filters (4)" }).waitFor();
      const pageOver = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(pageOver <= 0, `the list overflows by ${pageOver}px at ${width}px`);
      const open = await dialogOf(page, "leads", "Filters (4)");
      const over = await open.evaluate((element) => element.scrollWidth - element.clientWidth);
      assert.ok(over <= 0, `the dialog overflows by ${over}px at ${width}px`);
      const narrow = await open.getByLabel("Value 4", { exact: true }).evaluate((element) => element.getBoundingClientRect().width);
      assert.ok(narrow >= 120, `the deepest value is ${narrow}px wide at ${width}px`);
      await snap(page, `filter-nested-${width}`);
    }
  });

  assert.deepEqual(errors, []);
});
