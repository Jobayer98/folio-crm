import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { choose } from "./combobox.mjs";
import { optionsOf, pick } from "./controls.mjs";
import { client, startStack } from "./stack.mjs";
import { hasFocus } from "./ui-ready.mjs";
import { startWeb } from "./web-server.mjs";
import { freePort } from "./free-port.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });

// TC-CFG-007 (tags part) AC-CFG-010: Settings → Customization → Tags for Managers, the tag picker in a record form,
// tags on the record page, an archived tag kept on records, and the list filter by tag, at 390 and 1440 px.
test("TC-CFG-007 tags in Settings, forms, record pages and filters in Chromium", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_customization_tags_ui_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());
  const owner = await user("Sam Lee");
  const manager = await user("Max Manager");
  const rep = await user("Rae Rep");
  const ws = await workspace("Northwind Studio", [
    { user: owner, role: "OWNER" },
    { user: manager, role: "MANAGER" },
    { user: rep, role: "REP" },
  ]);
  const leads = `/api/v1/workspaces/${ws.id}/leads`;
  for (const lastName of ["Adams", "Brown"]) {
    const res = await call("POST", "/api/v1/workspaces/{workspaceId}/leads", { path: leads, as: owner, body: { lastName, email: `${lastName}@example.com` } });
    assert.equal(res.status, 201, JSON.stringify(res.body));
  }

  const web = await startWeb(new URL(await app.getUrl()).port);
  cleanup.push(() => web.close());
  process.env.WEB_ORIGIN = web.origin;
  const browser = await chromium.launch();
  cleanup.push(() => browser.close());
  const errors = [];
  async function open(as, width = 1440) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: "en-GB", reducedMotion: "reduce" });
    await context.addCookies([{ name: "folio_access", value: as.cookie.split("=")[1], url: web.origin, httpOnly: true, sameSite: "Lax" }]);
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    return page;
  }
  const snap = async (page, name) => {
    if (shots) await page.screenshot({ path: join(shots, `${name}.png`), fullPage: true });
  };
  const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  const settings = `${web.origin}/w/${ws.id}/settings/customization`;
  const tagsSection = (page) => page.getByRole("region", { name: "Tags" });
  const tagFact = (page) =>
    page.getByRole("region", { name: "Details" }).locator("div").filter({ has: page.locator("dt", { hasText: /^Tags$/ }) }).locator("dd");

  await t.test("a Manager sees only Tags, creates them, and is told when a name is taken", async () => {
    const page = await open(manager);
    await page.goto(settings);
    const section = tagsSection(page);
    await section.getByText("No tags yet.", { exact: false }).waitFor();
    assert.equal(await page.getByRole("heading", { name: "Lead sources" }).count(), 0, "pick lists are for Owners and Admins");
    assert.equal(await page.getByRole("tab", { name: "Leads" }).count(), 0, "fields are for Owners and Admins");

    await section.getByRole("button", { name: "New tag" }).click();
    let dialog = page.getByRole("dialog", { name: "New tag" });
    await dialog.getByRole("button", { name: "Create tag" }).click();
    await dialog.getByText("Enter a name", { exact: false }).waitFor();
    await dialog.getByLabel("Name").fill("Newsletter");
    assert.equal(await dialog.getByRole("radio", { name: "Blue" }).getAttribute("data-state"), "checked", "blue by default");
    await dialog.getByRole("button", { name: "Create tag" }).click();
    await page.getByText("Tag “Newsletter” created.").waitFor();
    await section.getByRole("listitem").filter({ hasText: "Newsletter" }).getByText("0 records").waitFor();

    await section.getByRole("button", { name: "New tag" }).click();
    dialog = page.getByRole("dialog", { name: "New tag" });
    await dialog.getByLabel("Name").fill("newsletter");
    await dialog.getByRole("button", { name: "Create tag" }).click();
    await dialog.getByText("An active tag already has this name.").waitFor();
    await dialog.getByLabel("Name").fill("Sample requested");
    // Keyboard only for the colour.
    await dialog.getByRole("radio", { name: "Blue" }).focus();
    // Radix moves focus on a timer, so each step waits for the radio it lands on.
    for (const name of ["Teal", "Green", "Amber"]) {
      // Held until the focus has moved, as a finger does: a key let go before that moves the focus and not the choice.
      await page.keyboard.down("ArrowRight");
      await page.waitForFunction((label) => document.activeElement?.id === `tag-color-${label.toUpperCase()}`, name);
      await page.keyboard.up("ArrowRight");
    }
    await dialog.getByRole("radio", { name: "Amber", checked: true }).waitFor();
    await snap(page, "tags-new-1440");
    await dialog.getByRole("button", { name: "Create tag" }).click();
    await page.getByText("Tag “Sample requested” created.").waitFor();

    await section.getByRole("button", { name: "Actions for Newsletter" }).click();
    await page.getByRole("menuitem", { name: "Edit…" }).click();
    dialog = page.getByRole("dialog", { name: "Edit Newsletter" });
    await dialog.getByLabel("Name").fill("Monthly newsletter");
    await dialog.getByRole("radio", { name: "Teal" }).click();
    await dialog.getByRole("button", { name: "Save tag" }).click();
    await page.getByText("“Monthly newsletter” saved.").waitFor();
    assert.equal(await hasFocus(page.getByRole("button", { name: "Actions for Monthly newsletter", exact: true })), true, "focus returns to the menu");
    const { rows } = await admin.query("select name, color from tags where workspace_id = $1 order by name", [ws.id]);
    assert.deepEqual(rows, [{ name: "Monthly newsletter", color: "TEAL" }, { name: "Sample requested", color: "AMBER" }]);
    await snap(page, "tags-settings-1440");
    await page.context().close();
  });

  await t.test("a Rep has no Customization tab", async () => {
    const page = await open(rep);
    await page.goto(`${web.origin}/w/${ws.id}/settings`);
    await page.getByRole("link", { name: "Members" }).first().waitFor();
    assert.equal(await page.getByRole("link", { name: "Customization" }).count(), 0);
    await page.context().close();
  });

  let leadUrl;
  await t.test("the lead form adds and removes tags; the record page shows them", async () => {
    const page = await open(owner);
    await page.goto(`${web.origin}/w/${ws.id}/leads`);
    await page.getByRole("button", { name: "New lead" }).first().click();
    const form = page.getByRole("dialog", { name: "New lead" });
    await form.getByLabel("Last name").fill("Clark");
    await form.getByLabel("Email").fill("clark@example.com");
    await choose(page, form, "Add a tag", "month", "Monthly newsletter");
    await choose(page, form, "Add a tag", "", "Sample requested");
    const chosen = form.getByRole("list", { name: "Chosen tags" });
    assert.deepEqual(await chosen.getByRole("listitem").allTextContents(), ["Monthly newsletter", "Sample requested"]);
    assert.equal(await form.getByRole("button", { name: "Add a tag", exact: true }).isDisabled(), true, "nothing left to add");
    await snap(page, "tags-lead-form-1440");
    const sent = page.waitForRequest((request) => request.method() === "POST" && request.url().endsWith("/leads"));
    await form.getByRole("button", { name: "Create lead" }).click();
    assert.equal(JSON.parse((await sent).postData()).tagIds.length, 2);
    await page.getByText("Lead created.").waitFor();
    leadUrl = page.url();
    assert.deepEqual(await tagFact(page).getByRole("listitem").allTextContents(), ["Monthly newsletter", "Sample requested"]);

    await page.getByRole("button", { name: "Edit", exact: true }).click();
    const edit = page.getByRole("dialog", { name: "Edit lead" });
    await edit.getByRole("button", { name: "Remove tag Monthly newsletter" }).click();
    const patch = page.waitForRequest((request) => request.method() === "PATCH" && request.url().includes("/leads/"));
    await edit.getByRole("button", { name: "Save changes" }).click();
    const body = JSON.parse((await patch).postData());
    const { rows: [sample] } = await admin.query("select id from tags where name = 'Sample requested'");
    assert.deepEqual(body.tagIds, [sample.id], "the new set only");
    await page.getByText("Lead saved.").waitFor();
    assert.deepEqual(await tagFact(page).getByRole("listitem").allTextContents(), ["Sample requested"]);
    await snap(page, "tags-lead-detail-1440");
    await page.context().close();
  });

  await t.test("an archived tag stays on the record and is no longer offered", async () => {
    const page = await open(manager);
    await page.goto(settings);
    const section = tagsSection(page);
    await section.getByRole("listitem").filter({ hasText: "Sample requested" }).getByText("1 record").waitFor();
    await section.getByRole("button", { name: "Actions for Sample requested" }).click();
    await page.getByRole("menuitem", { name: "Archive…" }).click();
    await page.getByRole("alertdialog", { name: "Archive Sample requested?" }).getByRole("button", { name: "Archive tag" }).click();
    await page.getByText("“Sample requested” archived.", { exact: false }).waitFor();
    await section.getByText("Archived tags (1)").waitFor();
    await page.context().close();

    const ownerPage = await open(owner);
    await ownerPage.goto(leadUrl);
    await tagFact(ownerPage).getByText("Sample requested (archived)").waitFor();
    await ownerPage.getByRole("button", { name: "Edit", exact: true }).click();
    const edit = ownerPage.getByRole("dialog", { name: "Edit lead" });
    await edit.getByRole("list", { name: "Chosen tags" }).getByText("Sample requested (archived)").waitFor();
    await edit.getByRole("button", { name: "Add a tag", exact: true }).click();
    assert.deepEqual(await ownerPage.getByRole("option").allTextContents(), ["Monthly newsletter"], "archived tags are not offered");
    await ownerPage.keyboard.press("Escape");
    await ownerPage.context().close();
  });

  await t.test("the leads list filters by tag", async () => {
    const page = await open(owner);
    await page.goto(`${web.origin}/w/${ws.id}/leads`);
    await page.getByRole("link", { name: "Clark" }).waitFor();
    await page.getByRole("button", { name: "Add filter", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Filter leads" });
    await pick(page, dialog.getByLabel("Field 1", { exact: true }), "Tags");
    assert.deepEqual(await optionsOf(page, dialog.getByLabel("Condition 1", { exact: true })), ["is any of", "is not set", "is set"]);
    await pick(page, dialog.getByLabel("Condition 1", { exact: true }), "is any of");
    await choose(page, dialog, "Value 1", "sample", /^Sample requested \(archived\)/);
    await dialog.getByRole("button", { name: "Apply filters" }).click();
    await page.waitForFunction(() => {
      const names = [...document.querySelectorAll("main a[href*='/leads/']")].map((a) => a.textContent?.trim());
      return names.length > 0 && names.every((name) => name?.includes("Clark"));
    });
    await page.context().close();
  });

  await t.test("390 px: Settings and the picker fit the phone", async () => {
    const page = await open(manager, 390);
    await page.goto(settings);
    await tagsSection(page).getByRole("button", { name: "Actions for Monthly newsletter" }).waitFor();
    assert.equal(await fits(page), true, "no sideways scroll in Settings");
    await snap(page, "tags-settings-390");
    await tagsSection(page).getByRole("button", { name: "New tag" }).click();
    await page.getByRole("dialog", { name: "New tag" }).getByLabel("Name").waitFor();
    await snap(page, "tags-new-390");
    await page.context().close();

    const ownerPage = await open(owner, 390);
    await ownerPage.goto(leadUrl);
    await ownerPage.getByRole("button", { name: "Edit", exact: true }).click();
    const edit = ownerPage.getByRole("dialog", { name: "Edit lead" });
    await choose(ownerPage, edit, "Add a tag", "", "Monthly newsletter");
    assert.equal(await fits(ownerPage), true, "no sideways scroll in the form");
    await snap(ownerPage, "tags-lead-form-390");
    await ownerPage.context().close();
    assert.deepEqual(errors, []);
  });
});
