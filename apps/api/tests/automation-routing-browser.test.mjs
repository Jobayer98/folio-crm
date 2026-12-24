import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { pick } from "./controls.mjs";
import { client, origin, startStack } from "./stack.mjs";
import { startWeb } from "./web-server.mjs";
import { freePort } from "./free-port.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });

const W = "/api/v1/workspaces/{workspaceId}";

// TC-AUT-008 Browser, AC-AUT-018 and AC-AUT-016: Settings → Automation → Lead routing, its test with a lead, and a form
// that uses it; states, keyboard, roles and widths.
test("TC-AUT-008 lead routing in Chromium", async (t) => {
  const { admin, user, workspace, redisCommand, cleanup } = await startStack(t, "folio_routing_ui_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());
  const [owner, hana, luis, manager] = [await user("Amara Okafor"), await user("Hana Kobayashi"), await user("Luis Ferreira"), await user("Marcus Bell")];
  const ws = await workspace("Lantern Bay Supply", [
    { user: owner, role: "OWNER" }, { user: hana, role: "REP" }, { user: luis, role: "REP" }, { user: manager, role: "MANAGER" },
  ]);
  const [ownerId, hanaId, luisId] = ws.memberships;
  const send = async (method, template, { status = 200, ...rest } = {}) => {
    await redisCommand("FLUSHALL");
    const configured = process.env.WEB_ORIGIN;
    process.env.WEB_ORIGIN = origin;
    const res = await call(method, template, { path: template.replace("{workspaceId}", ws.id), as: owner, ...rest }).finally(() => (process.env.WEB_ORIGIN = configured));
    assert.equal(res.status, status, JSON.stringify(res.body));
    return res.body.data;
  };
  const read = () => send("GET", `${W}/routing-rules`);
  await send("POST", `${W}/leads`, { body: { firstName: "Jordan", lastName: "Ellis", email: "jordan@example.com", source: "WEBSITE" }, status: 201 });
  await send("POST", `${W}/leads`, { body: { firstName: "Ruth", lastName: "Abernathy", email: "ruth@example.com", source: "REFERRAL" }, status: 201 });
  await send("POST", `${W}/teams`, { body: { name: "Field sales" }, status: 201 });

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
    if (shots) await on.screenshot({ path: join(shots, `routing-${name}.png`), fullPage: true });
  };
  const url = `${web.origin}/w/${ws.id}/settings/automation?tab=routing`;
  const routingApi = "**/api/v1/workspaces/*/routing-rules";
  const table = page.getByRole("table", { name: "Lead routing rules" });
  const dialog = page.getByRole("dialog");
  const button = (name) => page.getByRole("button", { name, exact: true });
  const focused = () => page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.id);
  const names = async () => (await read()).rules.map((rule) => rule.name);
  // A member's option also shows their role.
  const pickMember = async (trigger, member) => {
    await trigger.click();
    await page.getByRole("option", { name: new RegExp(`^${member}`) }).click();
  };
  const add = (member) => pickMember(dialog.locator("#routing-members"), member);

  await t.test("loading, a failure with a retry, and no rules yet", async () => {
    let release;
    const held = new Promise((resolve) => (release = resolve));
    await page.route(routingApi, async (route) => {
      await held;
      await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { code: "UNAVAILABLE", message: "x", requestId: "req-routing" } }) });
    });
    await page.goto(url);
    await page.getByRole("status").getByText("Loading lead routing").waitFor();
    assert.equal(await page.getByText("No routing rules yet").count(), 0);
    release();
    await page.getByText("Reference: req-routing").waitFor();
    await page.unroute(routingApi);
    await button("Try again").click();
    await page.getByRole("heading", { name: "No routing rules yet" }).waitFor();
    assert.equal(await page.getByRole("link", { name: "New rule" }).count(), 0, "that button belongs to the other tab");
    await snap("empty-1440");
  });

  await t.test("a rule says what is missing, and is saved with a condition and two members", async () => {
    await button("Add rule").click();
    await dialog.getByRole("button", { name: "Add rule" }).click();
    await dialog.getByText("Give the rule a name.").waitFor();
    await dialog.getByText("Choose who gets the leads.").waitFor();
    assert.equal(await focused(), "routing-name");
    await snap("missing-1440");
    await dialog.getByLabel("Rule name").fill("Website leads");
    await dialog.getByRole("button", { name: "Add condition" }).click();
    await pick(page, dialog.getByLabel("Field 1"), "Source");
    await pick(page, dialog.getByLabel("Value 1"), "Website");
    await snap("condition-1440");
    // Escape leaves the condition, not the whole rule.
    await dialog.getByRole("button", { name: "Use this condition" }).focus();
    await page.keyboard.press("Escape");
    assert.equal(await dialog.getByLabel("Rule name").inputValue(), "Website leads");
    await dialog.getByText("Every lead", { exact: true }).waitFor();
    await dialog.getByRole("button", { name: "Add condition" }).click();
    await pick(page, dialog.getByLabel("Field 1"), "Source");
    await pick(page, dialog.getByLabel("Value 1"), "Website");
    await dialog.getByRole("button", { name: "Use this condition" }).click();
    await dialog.getByText("Source is Website", { exact: true }).waitFor();
    await add("Hana Kobayashi");
    await add("Luis Ferreira");
    await snap("dialog-1440");
    await dialog.getByRole("button", { name: "Add rule" }).click();
    await dialog.waitFor({ state: "detached" });
    await table.getByText("Hana Kobayashi, Luis Ferreira").waitFor();
    await table.getByText("Source is Website", { exact: true }).waitFor();
    const { rules: [rule] } = await read();
    assert.deepEqual([rule.strategy, rule.members.map((one) => one.membershipId), rule.active], ["ROUND_ROBIN", [hanaId, luisId], true]);
  });

  await t.test("a team, one fixed member with a fallback, and the workspace's fallback", async () => {
    await button("Add rule").click();
    await dialog.getByLabel("Rule name").fill("Field team");
    await dialog.getByText("Fewest open leads", { exact: true }).click();
    await dialog.getByRole("button", { name: "A team" }).click();
    await dialog.getByRole("button", { name: "Add rule" }).click();
    await dialog.getByText("Choose a team.", { exact: true }).waitFor();
    await pick(page, dialog.getByRole("combobox", { name: "Team" }), "Field sales");
    await dialog.getByRole("button", { name: "Add rule" }).click();
    await table.getByText("Team Field sales").waitFor();
    await button("Add rule").click();
    await dialog.getByLabel("Rule name").fill("Everything else");
    await dialog.getByText("Always the same member", { exact: true }).click();
    await add("Luis Ferreira");
    await pickMember(dialog.getByLabel("If this member is not available"), "Hana Kobayashi");
    await dialog.getByRole("button", { name: "Add rule" }).click();
    await table.getByText("Otherwise Hana Kobayashi").waitFor();
    await pickMember(page.locator("#routing-fallback"), "Amara Okafor");
    await page.getByText("Fallback saved").waitFor();
    assert.equal((await read()).fallback.membershipId, ownerId);
    await snap("rules-1440");
  });

  await t.test("the order changes with the keyboard, and focus stays with the rule", async () => {
    await button("Move Everything else up").focus();
    await page.keyboard.press("Enter");
    await page.getByText("“Everything else” is now rule 2").waitFor();
    await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Move Everything else up");
    await page.keyboard.press("Enter");
    await page.getByText("“Everything else” is now rule 1").waitFor();
    // At the top there is no further up.
    await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Move Everything else down");
    assert.ok(await button("Move Everything else up").isDisabled());
    assert.deepEqual(await names(), ["Everything else", "Website leads", "Field team"]);
    await page.keyboard.press("Enter");
    await page.getByText("“Everything else” is now rule 2").waitFor();
    assert.deepEqual(await names(), ["Website leads", "Everything else", "Field team"]);
  });

  await t.test("AC-AUT-018 a test with a lead says who would get it, and changes nothing", async () => {
    const before = (await admin.query("select id, owner_membership_id, version from leads order by id")).rows;
    await button("Test with a lead").click();
    assert.ok(await dialog.getByRole("button", { name: "Test", exact: true }).isDisabled());
    const lead = dialog.getByLabel("Lead", { exact: true });
    for (let i = 0; i < 2; i += 1) {
      await lead.click();
      await page.getByRole("option", { name: /Jordan Ellis/ }).click();
      await dialog.getByRole("button", { name: "Test", exact: true }).click();
      await dialog.getByText("Jordan Ellis would go to Hana Kobayashi, by rule 1, “Website leads”.").waitFor();
    }
    await snap("test-1440");
    await lead.click();
    await page.getByRole("option", { name: /Ruth Abernathy/ }).click();
    await dialog.getByRole("button", { name: "Test", exact: true }).click();
    await dialog.getByText("Ruth Abernathy would go to Luis Ferreira, by rule 2, “Everything else”.").waitFor();
    await admin.query("update workspace_memberships set status = 'DEACTIVATED', deactivated_at = now() where id = $1", [luisId]);
    await dialog.getByRole("button", { name: "Test", exact: true }).click();
    await dialog.getByText(/would go to Hana Kobayashi, because nobody else of rule 2/).waitFor();
    await dialog.getByRole("button", { name: "Close" }).last().click();
    assert.deepEqual((await admin.query("select id, owner_membership_id, version from leads order by id")).rows, before);
  });

  await t.test("someone who left is shown where they are named, and the list can still be changed", async () => {
    await page.reload();
    await table.getByText("Hana Kobayashi, Luis Ferreira (not available)").waitFor();
    await snap("unavailable-1440");
    await page.getByRole("switch", { name: "Field team on" }).click();
    await page.getByText("“Field team” is off").waitFor();
    assert.equal((await read()).rules[2].active, false);
    // Someone who leaves while the page is open cannot be chosen any more, and the page says why.
    await admin.query("update workspace_memberships set status = 'ACTIVE', deactivated_at = null where id = $1", [luisId]);
    await page.reload();
    await table.getByText("Hana Kobayashi, Luis Ferreira", { exact: true }).waitFor();
    await admin.query("update workspace_memberships set status = 'DEACTIVATED', deactivated_at = now() where id = $1", [luisId]);
    await pickMember(page.locator("#routing-fallback"), "Luis Ferreira");
    await page.getByText("Nothing was saved. Choose active members who can work on leads.").waitFor();
    await snap("refused-1440");
    assert.equal((await read()).fallback.membershipId, ownerId);
    await admin.query("update workspace_memberships set status = 'ACTIVE', deactivated_at = null where id = $1", [luisId]);
  });

  await t.test("a list someone else changed meanwhile is not overwritten", async () => {
    const { rules, fallback, version } = await read();
    const bodies = rules.map((rule) => ({ id: rule.id, name: rule.name, condition: rule.condition, strategy: rule.strategy, memberIds: rule.members.map((one) => one.membershipId), teamId: rule.team?.teamId ?? null, fallbackMembershipId: rule.fallback?.membershipId ?? null, active: rule.active }));
    bodies[0].name = "Web leads";
    await send("PUT", `${W}/routing-rules`, { body: { expectedVersion: version, fallbackMembershipId: fallback.membershipId, rules: bodies } });
    await button("Move Field team up").click();
    await page.getByRole("alert").first().waitFor();
    assert.deepEqual(await names(), ["Web leads", "Everything else", "Field team"]);
    await table.getByText("Web leads").waitFor();
    await button("Move Field team up").click();
    await page.getByText("“Field team” is now rule 2").waitFor();
  });

  await t.test("editing keeps the rule, and deleting asks first", async () => {
    const [{ id }] = (await read()).rules;
    await button("Edit Web leads").click();
    await dialog.getByRole("button", { name: "Remove Luis Ferreira" }).click();
    await dialog.getByRole("button", { name: "Save rule" }).click();
    await page.getByText("Rule saved").waitFor();
    const [kept] = (await read()).rules;
    assert.deepEqual([kept.id, kept.members.map((one) => one.membershipId)], [id, [hanaId]]);
    await button("Delete Field team").click();
    const confirm = page.getByRole("alertdialog").or(dialog);
    await confirm.getByRole("button", { name: "Cancel" }).click();
    assert.equal((await names()).length, 3);
    await button("Delete Field team").click();
    await confirm.getByRole("button", { name: "Delete rule" }).click();
    await page.getByText("Rule deleted").waitFor();
    await page.waitForFunction(() => document.activeElement?.id === "add-routing-rule");
    assert.deepEqual(await names(), ["Web leads", "Everything else"]);
  });

  await t.test("a form's new leads can go to whoever the rules choose, and so can a rule's step", async () => {
    await page.goto(`${web.origin}/w/${ws.id}/settings/integrations`);
    await page.getByRole("button", { name: "New form" }).first().click();
    await dialog.getByLabel("Name").fill("Quote request");
    await pick(page, dialog.getByLabel("Lead source"), "Website");
    await pick(page, dialog.getByRole("combobox", { name: "New leads go to" }), "Routing rules");
    await snap("form-1440");
    await dialog.getByRole("button", { name: "Create form" }).click();
    await page.waitForURL(/\/settings\/forms\/[0-9a-f-]{36}$/);
    await page.getByText("Whoever the routing rules choose").first().waitFor();
    assert.deepEqual((await admin.query("select owner_setting, default_owner_membership_id from capture_sources")).rows, [{ owner_setting: "ROUTING", default_owner_membership_id: null }]);
    await page.goto(`${web.origin}/w/${ws.id}/settings/automation/new`);
    await pick(page, page.getByLabel("Trigger"), "A lead is created");
    await page.getByRole("button", { name: "Add step" }).click();
    await page.getByRole("menuitem", { name: /assign/i }).or(page.getByRole("menuitem", { name: /owner/i })).first().click();
    await page.getByRole("list", { name: "Steps" }).getByLabel("New owner").click();
    await page.getByRole("option", { name: /Whoever the routing rules choose/ }).click();
    await snap("step-1440");
  });

  await t.test("the audit log says what happened to the rules", async () => {
    await page.goto(`${web.origin}/w/${ws.id}/settings/audit`);
    await page.getByText("Added a lead routing rule").first().waitFor();
    await page.getByText("Changed the order of the lead routing rules").first().waitFor();
  });

  await t.test("a Manager reads the rules and cannot change them", async () => {
    const other = await open(manager);
    await other.goto(url);
    await other.getByRole("table", { name: "Lead routing rules" }).getByText("Web leads").waitFor();
    for (const name of [/^Add rule/, /^Test with/, /^Edit/, /^Move/, /^Delete/]) assert.equal(await other.getByRole("button", { name }).count(), 0, String(name));
    assert.equal(await other.getByRole("switch").count(), 0);
    await other.getByText("Amara Okafor").first().waitFor();
    await snap("manager-1440", other);
    await other.context().close();
  });

  await t.test("every width without a page wider than the screen", async () => {
    for (const width of [320, 390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(url);
      await table.getByText("Web leads").waitFor();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow <= 0, `overflows by ${overflow}px at ${width}px`);
      const hidden = await table.evaluate((element) => element.parentElement.scrollWidth - element.parentElement.clientWidth);
      assert.ok(hidden <= 0, `the table hides ${hidden}px at ${width}px`);
      await snap(`rules-${width}`);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await button("Edit Web leads").click();
    await dialog.getByLabel("Rule name").waitFor();
    assert.ok((await dialog.evaluate((element) => element.scrollWidth - element.clientWidth)) <= 0);
    await snap("dialog-390");
  });

  assert.deepEqual(errors, []);
});
