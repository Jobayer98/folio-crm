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

// TC-ANL-008 Browser: the header's search. Keyboard only from opening to a record (AC-ANL-034), each member's own
// results, short and unmatched text, loading, failure and retry, an older answer arriving late, markup as text, and the
// layout from 320 to 1440 px.
test("TC-ANL-008 global search in Chromium", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_search_ui_test");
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
  const lead = (last, email, values) =>
    admin.query("insert into leads (workspace_id, last_name, email, company_name, owner_membership_id) values ($1, $2, $3, $4, $5) returning id", [
      ws.id, last, email, values?.company ?? null, values?.owner ?? ownerId,
    ]);
  await admin.query("insert into companies (workspace_id, name, domain, owner_membership_id) values ($1, 'Atlas Freight', 'atlas.test', $2)", [ws.id, ownerId]);
  const { rows: [contact] } = await admin.query(
    "insert into contacts (workspace_id, first_name, last_name, email, owner_membership_id) values ($1, 'Kwame', 'Atlantis', 'kwame@example.test', $2) returning id",
    [ws.id, ownerId],
  );
  await lead("Atlee", "atlee@example.test", { company: xss, owner: repId });
  await lead("A.*+(b", "regex@example.test");
  await lead("W".repeat(150), "wide@example.test");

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
  const box = (page) => page.getByRole("combobox", { name: "Search leads, contacts, companies, deals and conversations" });
  const option = (page, name) => page.getByRole("option", { name });

  const page = await open(owner);
  await page.goto(`${web.origin}/w/${ws.id}/leads`);
  await page.getByRole("heading", { name: "Leads", level: 1 }).waitFor();
  const trigger = page.getByRole("button", { name: "Search", exact: true });
  await trigger.waitFor();

  await t.test("AC-ANL-034: the keyboard alone reaches, moves through and opens a result", async () => {
    await trigger.focus();
    await page.keyboard.press("Control+k");
    await box(page).waitFor();
    assert.equal(await box(page).evaluate((element) => element === document.activeElement), true);
    await page.keyboard.type("atl");
    await option(page, /Atlas Freight/).waitFor();
    await page.getByText("3 results shown.").waitFor();
    const groups = await page.getByRole("listbox", { name: "Results" }).getByRole("group").evaluateAll((list) => list.map((group) => group.querySelector("p").textContent));
    assert.deepEqual(groups, ["Companies", "Contacts", "Leads"], "a kind without matches is left out");
    const chosen = () => page.evaluate(() => {
      const id = document.querySelector('[role="combobox"][aria-activedescendant]')?.getAttribute("aria-activedescendant");
      const element = id && document.getElementById(id);
      return element?.getAttribute("aria-selected") === "true" ? element.textContent : null;
    });
    assert.match(await chosen(), /Atlas Freight/);
    await page.keyboard.press("ArrowUp");
    assert.match(await chosen(), /Atlee/, "up from the first goes to the last");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    assert.match(await chosen(), /Kwame Atlantis/);
    await snap(page, "search-1440");
    await page.keyboard.press("Enter");
    await page.waitForURL(`**/contacts/${contact.id}`);
    await box(page).waitFor({ state: "detached" });
    await page.getByRole("heading", { name: "Kwame Atlantis" }).waitFor();
  });

  await t.test("Escape closes it, returns focus and forgets the text", async () => {
    await trigger.focus();
    await page.keyboard.press("Enter");
    await page.keyboard.type("atl");
    await option(page, /Atlas Freight/).waitFor();
    await page.keyboard.press("Escape");
    await box(page).waitFor({ state: "detached" });
    assert.equal(await trigger.evaluate((element) => element === document.activeElement), true);
    await trigger.click();
    assert.equal(await box(page).inputValue(), "");
    await page.getByText("Find a record by its name").waitFor();
    await page.keyboard.press("Enter");
    assert.equal(await box(page).count(), 1, "Enter without results does nothing");
  });

  await t.test("short text, no match, and text that looks like code", async () => {
    let asked = 0;
    const count = (request) => {
      if (request.url().endsWith("/search")) asked += 1;
    };
    page.on("request", count);
    await box(page).fill(" a ");
    await page.getByText("Type at least 2 characters.").waitFor();
    await page.waitForTimeout(500);
    assert.equal(asked, 0, "one character asks nothing");
    page.off("request", count);
    await box(page).fill("zzz");
    await page.getByText("No records match “zzz”.").waitFor();
    await box(page).fill("a.*+(");
    await option(page, /A\.\*\+\(b/).waitFor();
    assert.equal(await option(page, /A\.\*\+\(b/).locator("strong").first().textContent(), "A.*+(");
    await box(page).fill("<img");
    await option(page, /Atlee/).getByText(xss).waitFor();
  });

  await t.test("loading, failure and retry, and an older answer arriving late", async () => {
    let mode = "hold";
    const held = [];
    await page.route("**/search", async (route) => {
      const { q } = route.request().postDataJSON();
      if (mode === "fail") return route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { code: "UNAVAILABLE", message: "x", requestId: "req-search" } }) });
      if (mode === "hold" && q === "kwame") await new Promise((resolve) => held.push(resolve));
      return route.continue().catch(() => undefined);
    });
    await box(page).fill("");
    await box(page).fill("kwame");
    await page.waitForFunction(() => document.querySelector('[role="dialog"] [aria-busy="true"]'));
    await box(page).fill("atlas");
    await option(page, /Atlas Freight/).waitFor();
    for (const release of held) release();
    await page.waitForTimeout(300);
    assert.equal(await page.getByRole("option").count(), 1, "the late answer does not replace the newer one");
    mode = "fail";
    await box(page).fill("atlantis");
    await page.getByText("Reference: req-search").waitFor();
    assert.equal(await page.getByRole("option").count(), 0);
    mode = "pass";
    await page.getByRole("button", { name: "Try again" }).click();
    await option(page, /Kwame Atlantis/).waitFor();
    await page.unroute("**/search");
    await option(page, /Kwame Atlantis/).click();
    await page.getByRole("heading", { name: "Kwame Atlantis" }).waitFor();
    await box(page).waitFor({ state: "detached" });
  });

  await t.test("a Rep finds only their own records, and the shortcut does not cover an open form", async () => {
    const other = await open(rep);
    await other.goto(`${web.origin}/w/${ws.id}/leads`);
    await other.getByRole("button", { name: "New lead" }).first().click();
    await other.getByRole("dialog", { name: "New lead" }).waitFor();
    await other.keyboard.press("Control+k");
    assert.equal(await box(other).count(), 0);
    await other.keyboard.press("Escape");
    await other.getByRole("dialog", { name: "New lead" }).waitFor({ state: "detached" });
    await other.keyboard.press("Control+k");
    await box(other).fill("atl");
    await option(other, /Atlee/).waitFor();
    assert.equal(await other.getByRole("option").count(), 1);
    await other.context().close();
  });

  await t.test("every width", async () => {
    for (const width of [320, 375, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 700 });
      await page.goto(`${web.origin}/w/${ws.id}/contacts/${contact.id}`);
      await trigger.click();
      await box(page).fill("ww");
      await option(page, /WWW/).waitFor();
      const overflow = await page.evaluate(() => {
        const dialog = document.querySelector('[role="dialog"]');
        const bounds = dialog.getBoundingClientRect();
        return { page: document.documentElement.scrollWidth - window.innerWidth, dialog: dialog.scrollWidth - dialog.clientWidth, right: bounds.right - window.innerWidth, left: -bounds.left };
      });
      for (const [where, value] of Object.entries(overflow)) assert.ok(value <= 0, `${where} overflows by ${value}px at ${width}px`);
      await box(page).fill("atl");
      await option(page, /Atlas/).waitFor();
      await snap(page, `search-${width}`);
      await page.getByRole("button", { name: "Close search" }).click();
      await snap(page, `search-header-${width}`);
    }
  });

  assert.deepEqual(errors, []);
});
