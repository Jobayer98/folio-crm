import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { LeadScoring } from "../dist/leads/scoring.js";
import { pick } from "./controls.mjs";
import { startStack } from "./stack.mjs";
import { hasFocus } from "./ui-ready.mjs";
import { startWeb } from "./web-server.mjs";
import { freePort } from "./free-port.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });

// TC-LEA-022 Browser, AC-LEA-040: Settings → Lead scoring (rules, bands, trying a lead, saving, progress, versions) and
// the score with its reasons on the leads list and the lead page; states, keyboard, roles and widths.
test("TC-LEA-022 lead scoring in Chromium", async (t) => {
  const { admin, user, workspace, redisCommand, cleanup } = await startStack(t, "folio_lead_scoring_ui_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const scoring = app.get(LeadScoring);
  const [owner, rep] = [await user("Amara Okafor"), await user("Hana Kobayashi")];
  const ws = await workspace("Lantern Bay Supply", [{ user: owner, role: "OWNER" }, { user: rep, role: "REP" }]);
  for (const [first, last, company, source, status, phone, mine] of [
    ["Jordan", "Ellis", "Harborline Freight", "WEBSITE", "CONTACTED", "+14155550100", true],
    ["Ruth", "Abernathy", "Greenleaf Grocers", "WEBSITE", "NEW", null, false],
    ["Samuel", "Adeyemi", null, "REFERRAL", "NEW", null, false],
  ]) {
    await admin.query("insert into leads (workspace_id, first_name, last_name, company_name, email, source, status, phone, owner_membership_id) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)", [
      ws.id, first, last, company, `${last.toLowerCase()}@example.com`, source, status, phone, mine ? ws.memberships[1] : null,
    ]);
  }
  const { rows: [jordan] } = await admin.query("select id from leads where last_name = 'Ellis'");

  const web = await startWeb(new URL(await app.getUrl()).port);
  cleanup.push(() => web.close());
  process.env.WEB_ORIGIN = web.origin;
  const browser = await chromium.launch();
  cleanup.push(() => browser.close());
  const errors = [];
  const open = async (as) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "en-GB", reducedMotion: "reduce" });
    await context.addCookies([{ name: "folio_access", value: as.cookie.split("=")[1], url: web.origin, httpOnly: true, sameSite: "Lax" }]);
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    return page;
  };
  const page = await open(owner);
  t.beforeEach(() => redisCommand("FLUSHALL"));
  const snap = async (name, on = page) => {
    if (shots) await on.screenshot({ path: join(shots, `scoring-${name}.png`), fullPage: true });
  };
  const settings = `${web.origin}/w/${ws.id}/settings/scoring`;
  const model = "**/api/v1/workspaces/*/scoring-model";
  const save = page.getByRole("button", { name: "Save and rescore" });
  const dialog = page.getByRole("dialog");
  const rules = page.getByRole("table", { name: "Rules" });

  await t.test("loading, and failure with a retry", async () => {
    let release;
    const held = new Promise((resolve) => (release = resolve));
    await page.route(model, async (route) => {
      await held;
      await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { code: "UNAVAILABLE", message: "x", requestId: "req-scoring" } }) });
    });
    await page.goto(settings);
    await page.getByRole("status").getByText("Loading the scoring rules").waitFor();
    assert.equal(await page.getByText("No rules yet").count(), 0);
    await snap("loading-1440");
    release();
    await page.getByText("Reference: req-scoring").waitFor();
    await page.unroute(model);
    await page.getByRole("button", { name: "Try again" }).click();
    await page.getByText("No rules yet").waitFor();
    await snap("empty-1440");
  });

  await t.test("a workspace that does not score leads shows no score", async () => {
    await page.goto(`${web.origin}/w/${ws.id}/leads`);
    await page.getByRole("link", { name: "Jordan Ellis" }).first().waitFor();
    assert.equal(await page.getByRole("columnheader", { name: "Score" }).count(), 0);
    await page.goto(settings);
    await page.getByText("No rules yet").waitFor();
  });

  await t.test("a rule needs a label, points and a complete condition", async () => {
    assert.ok(await save.isDisabled());
    await page.getByRole("button", { name: "Add rule" }).click();
    await dialog.getByRole("button", { name: "Add rule" }).click();
    await dialog.getByText("Enter a label.").waitFor();
    await dialog.getByText("Enter a whole number from −100 to 100.").waitFor();
    assert.equal(await page.evaluate(() => document.activeElement.id), "rule-label");
    await snap("rule-errors-1440");
    await dialog.getByLabel("Label").fill("Asked us directly");
    await dialog.getByLabel("Points").fill("101");
    await dialog.getByRole("button", { name: "Add rule" }).click();
    await dialog.getByText("Enter a whole number from −100 to 100.").waitFor();
    await dialog.getByLabel("Points").fill("20");
    // The score itself is not among the fields a rule can use.
    await pick(page, dialog.getByLabel("Field 1"), "Source");
    await dialog.getByRole("button", { name: "Add rule" }).click();
    assert.ok(await dialog.isVisible());
    await pick(page, dialog.getByLabel("Value 1"), "Website");
    await snap("rule-1440");
    await dialog.getByRole("button", { name: "Add rule" }).click();
    await rules.getByRole("cell", { name: "Source is Website" }).waitFor();
    await page.getByText("You have unsaved changes.").waitFor();
  });

  await t.test("a second rule with the keyboard, and bands that must differ", async () => {
    await page.getByRole("button", { name: "Add rule" }).focus();
    await page.keyboard.press("Enter");
    await dialog.getByLabel("Label").waitFor();
    await dialog.getByLabel("Label").focus();
    await page.keyboard.type("Harder to reach");
    await page.keyboard.press("Tab");
    await page.keyboard.type("-10");
    for (const [name, option] of [["Field 1", "Phone"], ["Condition 1", "is not set"]]) {
      await dialog.getByRole("combobox", { name }).focus();
      await page.keyboard.press("Enter");
      const choice = page.getByRole("option", { name: option, exact: true });
      await choice.waitFor();
      await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "option");
      await page.keyboard.type(option);
      await page.waitForFunction((text) => document.activeElement?.textContent === text, option);
      await page.keyboard.press("Enter");
      await choice.waitFor({ state: "detached" });
      assert.ok(await hasFocus(dialog.getByRole("combobox", { name })), "a closed list gives the focus back");
    }
    await dialog.getByRole("button", { name: "Add rule" }).focus();
    await page.keyboard.press("Enter");
    await rules.getByRole("cell", { name: "Phone is not set" }).waitFor();
    await rules.getByRole("cell", { name: "−10" }).waitFor();

    const starts = page.getByLabel("Starts at");
    await starts.nth(0).fill("20");
    await starts.nth(1).fill("20");
    await save.click();
    await page.getByText("Each band starts higher than the one before it.").waitFor();
    // The page moves the focus a frame after the message; typing before that would land in the other field.
    assert.ok(await hasFocus(starts.nth(0)), "the field in error has the focus");
    await starts.nth(1).fill("");
    await save.click();
    await page.getByText("Enter a whole number from -1000 to 1000.").waitFor();
    assert.ok(await hasFocus(starts.nth(1)), "the field in error has the focus");
    await starts.nth(1).fill("10");
    for (const range of ["20 or more", "10 to 19", "below 10"]) await page.getByText(range, { exact: true }).waitFor();
  });

  await t.test("trying the unsaved rules on a lead", async () => {
    await page.getByRole("button", { name: "Try on a lead" }).click();
    await dialog.getByRole("combobox", { name: "Lead" }).or(dialog.getByLabel("Lead", { exact: true })).first().click();
    await page.getByPlaceholder("Search name, company or email").fill("Ruth");
    await page.getByRole("option", { name: /Ruth Abernathy/ }).click();
    const reasons = dialog.getByRole("list", { name: "Rules that matched" });
    await reasons.waitFor();
    assert.deepEqual(await reasons.getByRole("listitem").allTextContents(), ["Asked us directly+20", "Harder to reach−10"]);
    await dialog.getByText("10", { exact: true }).waitFor();
    await dialog.getByText("Warm", { exact: true }).waitFor();
    await snap("try-1440");
    await page.keyboard.press("Escape");
    assert.equal((await admin.query("select count(*)::int from scoring_models")).rows[0].count, 0);
  });

  await t.test("saved but not started: the page says so and offers it", async () => {
    await page.route("**/versions/1/activate", (route) => route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { code: "UNAVAILABLE", message: "x", requestId: "req-activate" } }) }));
    await save.click();
    await page.getByText("Version 1 is saved but not in use.").waitFor();
    await page.getByText("Reference: req-activate").waitFor();
    assert.ok(await save.isDisabled());
    await snap("not-started-1440");
    await page.unroute("**/versions/1/activate");
    await page.getByRole("button", { name: "Start using it" }).click();
    await page.getByText("Version 1 is in use. Rescoring 3 leads.").waitFor();
  });

  await t.test("rescoring shows its progress and then goes away", async () => {
    // The worker is not running here, so the leads wait until this test scores them.
    const bar = page.getByRole("progressbar", { name: "Leads rescored" });
    await bar.waitFor();
    await page.getByText("0 of 3").waitFor();
    await scoring.scoreBatch(ws.id, 2);
    await page.getByText("2 of 3").waitFor();
    assert.equal(await bar.getAttribute("aria-valuenow"), "67");
    await snap("progress-1440");
    await scoring.round();
    await bar.waitFor({ state: "detached" });
    await snap("data-1440");
  });

  await t.test("AC-LEA-040 the list shows, explains, sorts and filters by score", async () => {
    await page.goto(`${web.origin}/w/${ws.id}/leads`);
    const button = page.getByRole("button", { name: "Score 20, Hot. Why this score" });
    await button.waitFor();
    await page.getByRole("button", { name: "Score 0, Cold. Why this score" }).or(page.getByRole("button", { name: "Score −10, Cold. Why this score" })).first().waitFor();
    await button.focus();
    await page.keyboard.press("Enter");
    const why = page.getByRole("dialog", { name: "Why this score" });
    assert.deepEqual(await why.getByRole("listitem").allTextContents(), ["Asked us directly+20"]);
    await snap("why-1440");
    await page.keyboard.press("Escape");
    await why.waitFor({ state: "detached" });
    assert.ok(await button.evaluate((element) => element === document.activeElement));
    const names = () => page.locator("tbody .record-link").allTextContents();
    await page.getByRole("button", { name: "Score", exact: true }).click();
    await page.waitForURL(/sort=score/);
    await page.waitForFunction(() => document.querySelector("tbody .record-link")?.textContent === "Jordan Ellis");
    assert.deepEqual(await names(), ["Jordan Ellis", "Ruth Abernathy", "Samuel Adeyemi"]);
    await page.getByRole("button", { name: "Score", exact: true }).click();
    await page.waitForFunction(() => document.querySelector("tbody .record-link")?.textContent === "Samuel Adeyemi");
    await page.getByRole("button", { name: "Add filter" }).click();
    await pick(page, dialog.getByLabel("Field 1"), "Score band");
    await pick(page, dialog.getByLabel("Value 1"), "Warm");
    await dialog.getByRole("button", { name: "Apply filters" }).click();
    await page.waitForFunction(() => document.querySelectorAll("tbody .record-link").length === 1);
    assert.deepEqual(await names(), ["Ruth Abernathy"]);
  });

  await t.test("AC-LEA-040 the lead page explains the score, to a member who can see the lead", async () => {
    const theirs = await open(rep);
    await theirs.goto(`${web.origin}/w/${ws.id}/leads/${jordan.id}`);
    await theirs.getByRole("button", { name: "Score 20, Hot. Why this score" }).click();
    await theirs.getByRole("dialog", { name: "Why this score" }).getByText("Asked us directly").waitFor();
    await snap("lead-1440", theirs);
    await theirs.goto(settings);
    await theirs.getByRole("heading", { name: "Page not found" }).waitFor();
    assert.equal(await theirs.getByRole("link", { name: "Lead scoring" }).count(), 0);
    await theirs.context().close();
  });

  await t.test("someone else saved meanwhile", async () => {
    await page.goto(settings);
    await rules.waitFor();
    await page.getByRole("button", { name: "More for Harder to reach" }).click();
    await page.getByRole("menuitem", { name: "Remove" }).click();
    await admin.query("insert into scoring_models (workspace_id, version, rules, bands, created_by_membership_id) select workspace_id, 2, rules, bands, created_by_membership_id from scoring_models where version = 1");
    await save.click();
    await page.getByText("Someone saved version 2 while you were editing.").waitFor();
    assert.ok(await save.isDisabled());
    await snap("overtaken-1440");
    await page.getByRole("button", { name: "Load the latest version" }).click();
    await rules.getByRole("cell", { name: "Phone is not set" }).waitFor();
  });

  await t.test("versions: an earlier one can be used again", async () => {
    const list = page.getByRole("list", { name: "Versions" });
    await list.getByText("In use").waitFor();
    await list.getByRole("button", { name: "Use version 2" }).click();
    await page.getByText("Version 2 is in use. Rescoring 3 leads.").waitFor();
    await scoring.round();
    await list.getByRole("button", { name: "Use version 1" }).click();
    await page.getByText("Version 1 is in use. Rescoring 3 leads.").waitFor();
    await scoring.round();
  });

  await t.test("a rule on something that is gone is marked, and the page asks for attention", async () => {
    await admin.query("insert into scoring_models (workspace_id, version, rules, bands, created_by_membership_id) select workspace_id, 3, $1, bands, created_by_membership_id from scoring_models where version = 1", [
      JSON.stringify([
        { label: "Large buyer", points: 25, condition: { op: "and", children: [{ field: "custom.volume", operator: "gte", value: "5000" }] } },
        { label: "A label as long as a label may be, sixty characters in total", points: 5, condition: { op: "or", children: [{ field: "source", operator: "in", value: ["WEBSITE", "REFERRAL"] }, { op: "and", children: [{ field: "phone", operator: "isNull", value: false }, { field: "companyName", operator: "contains", value: "Freight" }] }] } },
      ]),
    ]);
    await page.goto(settings);
    await page.getByRole("button", { name: "Start using it" }).click();
    await page.getByText("Version 3 is in use. Rescoring 3 leads.").waitFor();
    await page.getByText("A rule uses something that is no longer available").waitFor();
    await scoring.round();
    await rules.getByText("Gives no points:").waitFor();
    await rules.getByText("Source is any of Website, Referral or (Phone is set and Company name contains Freight)").or(rules.getByText(/Source is any of Website, Referral or \(Phone is set and Company.* contains Freight\)/)).first().waitFor();
    await page.getByRole("button", { name: "Edit Large buyer" }).click();
    await dialog.getByText("The saved condition no longer works").waitFor();
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
  });

  await t.test("AC-LEA-040 every width without a page wider than the screen", async () => {
    for (const width of [320, 390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      for (const [name, url, ready] of [
        ["settings", settings, () => rules.waitFor()],
        ["list", `${web.origin}/w/${ws.id}/leads`, () => page.getByRole("button", { name: /Why this score/ }).filter({ visible: true }).first().waitFor()],
        ["lead", `${web.origin}/w/${ws.id}/leads/${jordan.id}`, () => page.getByRole("button", { name: /Why this score/ }).waitFor()],
      ]) {
        await page.goto(url);
        await ready();
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        assert.ok(overflow <= 0, `${name} overflows by ${overflow}px at ${width}px`);
        await snap(`${name}-${width}`);
      }
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(settings);
    await page.getByRole("button", { name: "Add rule" }).click();
    await dialog.getByLabel("Label").waitFor();
    await snap("rule-390");
    assert.ok((await dialog.evaluate((element) => element.scrollWidth - element.clientWidth)) <= 0);
  });

  assert.deepEqual(errors, []);
});
