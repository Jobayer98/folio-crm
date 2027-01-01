import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { startStack } from "./stack.mjs";
import { hasFocus } from "./ui-ready.mjs";
import { startWeb } from "./web-server.mjs";
import { pick } from "./controls.mjs";
import { freePort } from "./free-port.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const widths = [320, 375, 768, 1024, 1440];
const xss = "<img src=x onerror=alert(1)>";

// TC-SAL-008 Browser: the deals page without a pipeline for an Owner and a Rep (AC-SAL-041), creating
// the first pipeline from the template (BR-SAL-022) with field errors, and the pipeline settings: reorder, edit an
// Open probability, Won shown read-only (AC-SAL-045), the last-of-category refusal (AC-SAL-006), add, archive and
// restore a stage, a stale version refreshed (AC-SAL-009), read-only settings for a Rep, markup as text, and no
// sideways page scroll from 320 to 1440 px.
test("TC-SAL-008 pipelines settings and the empty board in Chromium", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_pipelines_ui_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const web = await startWeb(new URL(await app.getUrl()).port);
  cleanup.push(() => web.close());
  process.env.WEB_ORIGIN = web.origin;

  const owner = await user("Sam Lee");
  const rep = await user("Rae Rep");
  const ws = await workspace("Northwind Studio", [{ user: owner, role: "OWNER" }, { user: rep, role: "REP" }]);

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
  const stageNames = (page) =>
    page.getByRole("list", { name: /^Stages of / }).first().locator(":scope > li").evaluateAll((items) =>
      items.map((li) => li.querySelector(".font-medium")?.textContent?.replace(/^Position \d+: /, "").trim()),
    );

  // AC-SAL-041: a Rep finds Deals in the navigation and is told to ask an Owner or Admin; no create action.
  const repPage = await open(rep);
  await repPage.goto(`${web.origin}/w/${ws.id}`);
  await repPage.getByRole("link", { name: "Deals" }).click();
  await repPage.getByRole("heading", { name: "No pipeline yet" }).waitFor();
  await repPage.getByText("Ask an Owner or Admin to set one up.").waitFor();
  assert.equal(await repPage.getByRole("button", { name: /create/i }).count(), 0);
  await noOverflow(repPage, "empty board for a Rep", "deals-empty-rep");

  // AC-SAL-041: an Owner is offered "Create your pipeline"; the dialog starts from the template.
  const page = await open(owner);
  await page.goto(`${web.origin}/w/${ws.id}/deals`);
  await page.getByRole("heading", { name: "Create your pipeline" }).waitFor();
  await noOverflow(page, "empty board for an Owner", "deals-empty-owner");
  await page.getByRole("button", { name: "Create your pipeline" }).click();
  const dialog = page.getByRole("dialog", { name: "Create pipeline" });
  await dialog.waitFor();
  const template = ["New", "Qualified", "Proposal", "Negotiation", "Won", "Lost"];
  for (const [index, name] of template.entries()) {
    assert.equal(await dialog.getByLabel(`Stage ${index + 1} name`).inputValue(), name);
  }
  assert.deepEqual(
    await Promise.all(template.map((_, i) => dialog.getByLabel(`Stage ${i + 1} win probability, percent`).inputValue())),
    ["10", "25", "50", "75", "100", "0"],
  );
  assert.equal(await dialog.getByLabel("Stage 5 win probability, percent").getAttribute("readonly"), "", "Won is read-only");
  await snap(page, "create-pipeline-dialog");
  await noOverflow(page, "create pipeline dialog", "create-pipeline-dialog");

  // Field errors: no name, an Open probability out of bounds, then no Lost stage. Nothing is sent until they are fixed.
  await dialog.getByLabel("Stage 1 win probability, percent").fill("101");
  await dialog.getByRole("button", { name: "Create pipeline" }).click();
  await dialog.getByText("Enter a pipeline name.").waitFor();
  await dialog.getByText("Enter a whole number from 0 to 100.").waitFor();
  assert.equal(await dialog.getByLabel("Pipeline name").getAttribute("aria-invalid"), "true");
  await dialog.getByLabel("Stage 1 win probability, percent").fill("10");
  await dialog.getByLabel("Pipeline name").fill("New business");
  await dialog.getByRole("button", { name: "Remove Lost" }).click();
  await dialog.getByRole("button", { name: "Create pipeline" }).click();
  await dialog.getByText("Add at least one Open, one Won and one Lost stage.", { exact: true }).waitFor();
  assert.equal(Number((await admin.query("select count(*) from pipelines where workspace_id = $1", [ws.id])).rows[0].count), 0);
  // Add the Lost stage back: a new row starts Open at 50; choosing Lost fixes it at 0.
  await dialog.getByRole("button", { name: "Add stage" }).click();
  await dialog.getByLabel("Stage 6 name").fill("Lost");
  await pick(page, dialog.getByLabel("Stage 6 kind"), "Lost");
  assert.equal(await dialog.getByLabel("Stage 6 win probability, percent").inputValue(), "0");
  await dialog.getByRole("button", { name: "Create pipeline" }).click();
  await dialog.waitFor({ state: "detached" });
  await page.getByRole("status").filter({ hasText: "Pipeline “New business” created." }).waitFor();
  // The deal list is the default view; the board is one link away (?view=board).
  await page.getByRole("navigation", { name: "Deal views" }).getByRole("link", { name: "Board" }).click();
  await page.waitForURL(/view=board/);
  const board = page.getByRole("region", { name: "New business board" });
  await board.waitFor();
  assert.deepEqual(await board.getByRole("heading", { level: 2 }).allTextContents(), template);
  // No deal exists yet: every column counts 0 deals with a zero total in the workspace currency (EUR), and
  // the Won and Lost columns say they hold the last 30 days (Sales §I getBoard). The board scrolls inside itself and
  // is reachable by keyboard; Owners get a link to the pipeline settings.
  assert.equal(await board.getByText("0 deals", { exact: true }).count(), template.length);
  assert.equal(await board.getByText("€0.00").count(), template.length);
  assert.equal(await board.getByText("No deals in this stage").count(), 4);
  await board.getByText("No deals won in the last 30 days").waitFor();
  await board.getByText("No deals lost in the last 30 days").waitFor();
  assert.equal(await board.getAttribute("tabindex"), "0");
  assert.equal(await page.getByRole("link", { name: "Manage pipelines" }).getAttribute("href"), `/w/${ws.id}/settings/pipelines`);
  await noOverflow(page, "board with columns", "deals-board-columns");
  for (const width of [768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await board.evaluate((el) => {
      el.scrollLeft = el.scrollWidth;
    });
    await snap(page, `deals-board-end-${width}`);
  }
  await page.setViewportSize({ width: 1440, height: 900 });

  // Settings → Pipelines: reorder with the buttons, edit an Open probability, Won is read-only.
  await page.goto(`${web.origin}/w/${ws.id}/settings/pipelines`);
  await page.getByRole("link", { name: "Pipelines", exact: true }).waitFor();
  await page.getByRole("heading", { name: "New business" }).waitFor();
  await page.getByRole("button", { name: "Move Proposal up" }).click();
  await page.waitForFunction(() => document.querySelector('[aria-label="Stages of New business"] li:nth-child(2)')?.textContent?.includes("Proposal"));
  assert.deepEqual(await stageNames(page), ["New", "Proposal", "Qualified", "Negotiation", "Won", "Lost"]);
  assert.equal(await page.getByRole("button", { name: "Move New up" }).isDisabled(), true);
  assert.equal(await page.getByRole("button", { name: "Move Lost down" }).isDisabled(), true);

  await page.getByRole("button", { name: "Actions for stage Qualified" }).click();
  await page.getByRole("menuitem", { name: "Edit…" }).click();
  const edit = page.getByRole("dialog", { name: "Edit Qualified" });
  await edit.getByLabel("Win probability (%)").fill("2.5");
  await edit.getByRole("button", { name: "Save stage" }).click();
  await edit.getByText("Enter a whole number from 0 to 100.").waitFor();
  await edit.getByLabel("Win probability (%)").fill("30");
  await edit.getByRole("button", { name: "Save stage" }).click();
  await edit.waitFor({ state: "detached" });
  await page.getByRole("status").filter({ hasText: "Stage “Qualified” saved." }).waitFor();
  assert.equal(
    (await admin.query("select probability from pipeline_stages where name = 'Qualified' and workspace_id = $1", [ws.id])).rows[0].probability,
    30,
  );
  assert.equal(
    await hasFocus(page.getByRole("button", { name: "Actions for stage Qualified" })),
    true,
    "focus returns to the menu button",
  );

  await page.getByRole("button", { name: "Actions for stage Won" }).click();
  await page.getByRole("menuitem", { name: "Edit…" }).click();
  const won = page.getByRole("dialog", { name: "Edit Won" });
  assert.equal(await won.getByLabel("Win probability (%)").inputValue(), "100");
  assert.equal(await won.getByLabel("Win probability (%)").getAttribute("readonly"), "");
  await won.getByText("Won stages always have 100 %.").waitFor();
  await won.getByRole("button", { name: "Cancel" }).click();

  // AC-SAL-006: the only Won stage cannot be archived; the dialog explains and stays open.
  await page.getByRole("button", { name: "Actions for stage Won" }).click();
  await page.getByRole("menuitem", { name: "Archive stage…" }).click();
  const archiveWon = page.getByRole("alertdialog").or(page.getByRole("dialog")).filter({ hasText: "Archive Won?" });
  await archiveWon.getByRole("button", { name: "Archive stage" }).click();
  await archiveWon.getByText(/needs at least one Open, one Won and one Lost stage/).waitFor();
  await archiveWon.getByRole("button", { name: "Cancel" }).click();

  // Add a stage, archive it, find it under Archived stages, restore it as the last column.
  await page.getByLabel("New stage").fill("Demo");
  await page.getByLabel("Win %").fill("40");
  await page.getByRole("button", { name: "Add stage" }).click();
  await page.getByRole("status").filter({ hasText: "Stage “Demo” added." }).waitFor();
  assert.equal(await page.getByLabel("New stage").inputValue(), "", "the form resets after the server confirms");
  await page.getByRole("button", { name: "Actions for stage Demo" }).click();
  await page.getByRole("menuitem", { name: "Archive stage…" }).click();
  await page.getByRole("button", { name: "Archive stage" }).click();
  await page.getByRole("status").filter({ hasText: "Stage “Demo” archived." }).waitFor();
  await page.getByText("Archived stages (1)").click();
  await page.getByRole("button", { name: "Restore" }).click();
  await page.getByRole("status").filter({ hasText: "restored as the last column" }).waitFor();
  assert.equal((await stageNames(page)).at(-1), "Demo");

  // Two quick moves in a row: the second uses the version the first returned (no false conflict), and each move is
  // announced in the status region for screen readers.
  await page.getByRole("button", { name: "Move Lost up" }).click();
  await page.getByRole("button", { name: "Move Lost up" }).click();
  await page.getByRole("status").filter({ hasText: "Lost moved to position 4." }).waitFor();
  await page.waitForFunction(() => document.querySelector('[aria-label="Stages of New business"] li:nth-child(4)')?.textContent?.includes("Lost"));
  assert.equal(await page.getByText("Someone changed this pipeline").count(), 0);
  await page.getByRole("button", { name: "Move Lost down" }).click();
  await page.getByRole("status").filter({ hasText: "Lost moved to position 5." }).waitFor();
  await page.getByRole("button", { name: "Move Lost down" }).click();
  await page.getByRole("status").filter({ hasText: "Lost moved to position 6." }).waitFor();

  // AC-SAL-009 in the UI: someone else changed the pipeline; the move is refused and the latest stages shown.
  await admin.query("update pipelines set version = version + 1 where workspace_id = $1", [ws.id]);
  await page.getByRole("button", { name: "Move Demo up" }).click();
  await page.getByText("Someone changed this pipeline while you were editing. The latest stages are shown.").waitFor();
  await page.getByRole("button", { name: "Move Demo up" }).click();
  await page.waitForFunction(() => document.querySelector('[aria-label="Stages of New business"] li:nth-last-child(2)')?.textContent?.includes("Demo"));

  // Markup in names is text (no dialog fires) and long names wrap.
  await page.getByRole("button", { name: "Create pipeline" }).click();
  const second = page.getByRole("dialog", { name: "Create pipeline" });
  await second.getByLabel("Pipeline name").fill(xss);
  await second.getByLabel("Stage 1 name").fill("A".repeat(100));
  await second.getByRole("button", { name: "Create pipeline" }).click();
  await second.waitFor({ state: "detached" });
  await page.getByRole("heading", { name: xss }).waitFor();
  await noOverflow(page, "pipeline settings", "pipeline-settings");

  // Rename to a taken name: the field shows the server's refusal and the dialog stays open.
  await page.getByRole("button", { name: `Actions for pipeline ${xss}` }).click();
  await page.getByRole("menuitem", { name: "Rename…" }).click();
  const rename = page.getByRole("dialog", { name: "Rename pipeline" });
  await rename.getByLabel("Pipeline name").fill("new BUSINESS");
  await rename.getByRole("button", { name: "Save name" }).click();
  await rename.getByText("An active pipeline already has this name.").waitFor();
  await rename.getByRole("button", { name: "Cancel" }).click();

  // Archive a pipeline and restore it from the archived list.
  await page.getByRole("button", { name: `Actions for pipeline ${xss}` }).click();
  await page.getByRole("menuitem", { name: "Archive…" }).click();
  await page.getByRole("button", { name: "Archive pipeline" }).click();
  await page.getByRole("heading", { name: "Archived pipelines" }).waitFor();
  await page.getByRole("button", { name: "Restore" }).click();
  await page.getByRole("status").filter({ hasText: "restored" }).waitFor();

  // A Rep reads the pipelines but has no configuration controls.
  await repPage.goto(`${web.origin}/w/${ws.id}/settings/pipelines`);
  await repPage.getByRole("heading", { name: "New business" }).waitFor();
  assert.equal(await repPage.getByRole("button", { name: /^Actions for|^Move |Create pipeline|Add stage/ }).count(), 0);
  await noOverflow(repPage, "pipeline settings for a Rep", "pipeline-settings-rep");
  // The Rep's board now has columns, and the pipeline selector because there are two.
  await repPage.goto(`${web.origin}/w/${ws.id}/deals?view=board`);
  await pick(repPage, repPage.getByLabel("Pipeline"), xss);
  await repPage.waitForURL(/pipeline=/);
  const xssBoard = repPage.getByRole("region", { name: `${xss} board` });
  await xssBoard.waitFor();
  assert.deepEqual(await xssBoard.getByRole("heading", { level: 2 }).allTextContents(), ["A".repeat(100), ...template.slice(1)]);
  assert.equal(await repPage.getByRole("link", { name: "Manage pipelines" }).count(), 0, "a Rep has no settings link");
  await noOverflow(repPage, "board with a long stage name", "deals-board-rep");

  // BR-SAL-028: a second Won stage shares the one Won column (named by its category, listing its stages); the
  // archived Won-stage rule is the same grouping. Columns keep the stage order; archived stages have no column (§J).
  const {
    rows: [business],
  } = await admin.query("select id from pipelines where workspace_id = $1 and name = 'New business'", [ws.id]);
  await admin.query(
    `insert into pipeline_stages (workspace_id, pipeline_id, name, category, probability, position)
     select $1, $2, 'Renewal won', 'WON', 100, max(position) + 1 from pipeline_stages where pipeline_id = $2 and archived_at is null`,
    [ws.id, business.id],
  );
  await repPage.goto(`${web.origin}/w/${ws.id}/deals?view=board&pipeline=${business.id}`);
  const businessBoard = repPage.getByRole("region", { name: "New business board" });
  await businessBoard.waitFor();
  assert.deepEqual(await businessBoard.getByRole("heading", { level: 2 }).allTextContents(), [
    "New",
    "Proposal",
    "Qualified",
    "Negotiation",
    "Won",
    "Demo",
    "Lost",
  ]);
  await businessBoard.getByText("Stages: Won, Renewal won").waitFor();
  assert.equal(await businessBoard.getByText("No deals won in the last 30 days").count(), 1);
  await businessBoard.evaluate((el) => {
    el.scrollLeft = el.scrollWidth;
  });
  await snap(repPage, "deals-board-grouped-1440");

  assert.deepEqual(dialogs, []);
  assert.deepEqual(errors, []);
});
