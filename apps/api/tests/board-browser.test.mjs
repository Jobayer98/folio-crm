import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { client, startStack } from "./stack.mjs";
import { startWeb } from "./web-server.mjs";
import { chosenIn, drag } from "./controls.mjs";
import { freePort } from "./free-port.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const widths = [320, 375, 768, 1024, 1440];
const xss = "<img src=x onerror=alert(1)>";
const template = [
  { name: "New", category: "OPEN", probability: 10 },
  { name: "Proposal", category: "OPEN", probability: 50 },
  { name: "Negotiation", category: "OPEN", probability: 70 },
  { name: "Won", category: "WON", probability: 100 },
  { name: "Lost", category: "LOST", probability: 0 },
];

// TC-SAL-008 Browser, the board: columns with counts, totals and probabilities; keyboard reordering and
// stage moves announced, with focus kept on the moved card (AC-SAL-037); a pointer drag between Open columns; a drop on
// Won opens the close dialog first; "Move to" from the card menu; a stale move rolled back with the message (AC-SAL-036);
// a title with markup shown as text (AC-SAL-039); an empty Open column offers "New deal" in that stage (AC-SAL-040);
// dragging to either edge of a board wider than the screen scrolls it, a column header takes a drop, and Escape, a
// release beside the board or a move still saving changes nothing;
// "Show more" past the first page; the board scrolls sideways inside its region with no page overflow from 320 to
// 1440 px (AC-SAL-038); a Rep sees no owner filter; 50 consecutive keyboard moves profiled for retained memory.
test("TC-SAL-008 the deal board in Chromium", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_board_ui_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());

  const owner = await user("Sam Lee");
  const rep = await user("Rae Rep");
  const ws = await workspace("Northwind Studio", [{ user: owner, role: "OWNER" }, { user: rep, role: "REP" }]);
  const [, repId] = ws.memberships;
  const newPipeline = async (name) => {
    const res = await call("POST", "/api/v1/workspaces/{workspaceId}/pipelines", {
      path: `/api/v1/workspaces/${ws.id}/pipelines`,
      as: owner,
      body: { name, stages: template },
    });
    assert.equal(res.status, 201);
    return res.body.data;
  };
  const pipeline = await newPipeline("New business");
  const bulk = await newPipeline("Bulk");
  const stageOf = (p, name) => p.stages.find((s) => s.name === name).id;
  const stageId = (name) => stageOf(pipeline, name);
  const newDeal = async (title, amount, extra = {}, p = pipeline, as = owner) => {
    const res = await call("POST", "/api/v1/workspaces/{workspaceId}/deals", {
      path: `/api/v1/workspaces/${ws.id}/deals`,
      as,
      body: { title, amount, pipelineId: p.id, stageId: stageOf(p, "New"), ...extra },
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return res.body.data;
  };
  const alpha = await newDeal("Alpha", "1000");
  const bravo = await newDeal("Bravo", "2000");
  const markup = await newDeal(xss, "500.5");
  await newDeal("Rae's deal", "300", { ownerMembershipId: repId }, pipeline, rep);
  for (let i = 1; i <= 52; i++) await newDeal(`Bulk ${String(i).padStart(2, "0")}`, "10", {}, bulk);

  const web = await startWeb(new URL(await app.getUrl()).port);
  cleanup.push(() => web.close());
  process.env.WEB_ORIGIN = web.origin;
  const order = async (stage) =>
    (
      await admin.query("select title from deals where stage_id = $1 and closed_at is null and archived_at is null order by sort_order", [stage])
    ).rows.map((r) => r.title);
  const kinds = async (id) => (await admin.query("select kind from deal_history where deal_id = $1 order by sequence", [id])).rows.map((r) => r.kind);

  const browser = await chromium.launch();
  cleanup.push(() => browser.close());
  const dialogs = [];
  const errors = [];
  async function open(who) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "en-GB", reducedMotion: "reduce" });
    await context.addCookies([{ name: "folio_access", value: who.cookie.split("=")[1], url: web.origin, httpOnly: true, sameSite: "Lax" }]);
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

  const page = await open(owner);
  await page.goto(`${web.origin}/w/${ws.id}/deals?view=board&pipeline=${pipeline.id}`);
  const region = page.getByRole("region", { name: "New business board" });
  await region.waitFor();
  const column = (name) => region.getByRole("listitem").filter({ has: page.getByRole("heading", { level: 2, name, exact: true }) });
  const cards = (name) => page.getByRole("list", { name: `${name} deals` }).locator("[data-card] a");
  const titles = async (name) => (await cards(name).allTextContents()).map((s) => s.trim());
  const announced = (text) => page.locator('p[role="status"][aria-live="polite"]').filter({ hasText: text }).waitFor();
  const grip = (title) => page.getByRole("button", { name: `Reorder ${title}`, exact: true });

  // Columns: the Open stages in order, then Won and Lost; counts, totals and probabilities from the server.
  assert.deepEqual(await region.getByRole("heading", { level: 2 }).allTextContents(), ["New", "Proposal", "Negotiation", "Won", "Lost"]);
  await column("New").getByText("Total €3,800.50").waitFor();
  assert.match(await column("New").textContent(), /4 deals/);
  assert.match(await column("New").textContent(), /10 %/);
  assert.deepEqual(await titles("New"), ["Alpha", "Bravo", xss, "Rae's deal"]);
  assert.equal(await page.locator("img[src=x]").count(), 0, "a title with markup is shown as text");
  await column("Proposal").getByText("No deals in this stage").waitFor();
  assert.equal(await region.getByText(/^Stages:/).count(), 0, "an Open column is one stage; only grouped Won or Lost columns list theirs");
  await column("Won").getByText("No deals won in the last 30 days").waitFor();
  await snap(page, "board-1440");

  // Keyboard: Down reorders within the stage, Right moves to the next stage; each move is announced and keeps focus.
  await grip("Alpha").focus();
  await page.keyboard.press("ArrowDown");
  await announced("Alpha moved to New, position 2 of 4.");
  assert.deepEqual(await order(stageId("New")), ["Bravo", "Alpha", xss, "Rae's deal"]);
  await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Reorder Alpha");
  await page.keyboard.press("ArrowUp");
  await announced("Alpha moved to New, position 1 of 4.");
  await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Reorder Alpha");
  await page.keyboard.press("ArrowUp");
  await announced("Alpha can't move further that way.");
  await page.keyboard.press("ArrowRight");
  await announced("Alpha moved to Proposal, position 1 of 1.");
  assert.deepEqual(await order(stageId("Proposal")), ["Alpha"]);
  await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Reorder Alpha");
  assert.deepEqual(await kinds(alpha.id), ["CREATED", "STAGE_CHANGED"], "reordering writes no history; the stage move does");
  await column("Proposal").getByText("Total €1,000.00").waitFor();
  await column("New").getByText("Total €2,800.50").waitFor();

  // Pointer: drag Bravo onto the Proposal column, below Alpha.
  await drag(page, page.locator(`[data-card="${bravo.id}"] article`), page.getByRole("list", { name: "Proposal deals" }), { x: 100, y: 300 });
  await announced("Bravo moved to Proposal, position 2 of 2.");
  assert.deepEqual(await order(stageId("Proposal")), ["Alpha", "Bravo"]);

  // A drop on Won opens the close dialog with Won chosen; nothing changes until it is confirmed.
  await drag(page, page.locator(`[data-card="${markup.id}"] article`), page.getByRole("list", { name: "Won deals" }));
  const close = page.getByRole("dialog", { name: "Close deal" });
  await close.waitFor();
  assert.equal(await close.getByRole("radio", { name: /^Won/ }).isChecked(), true);
  assert.equal(await page.locator("img[src=x]").count(), 0);
  await snap(page, "board-close-dialog-1440");
  await close.getByRole("button", { name: "Cancel" }).click();
  await close.waitFor({ state: "detached" });
  assert.deepEqual(await kinds(markup.id), ["CREATED"]);
  // Confirmed, the card lands in Won with its closing amount.
  await page.getByRole("button", { name: `Actions for ${xss}` }).click();
  await page.getByRole("menuitem", { name: "Close as won…" }).click();
  await close.getByRole("button", { name: "Close deal" }).click();
  await close.waitFor({ state: "detached" });
  assert.deepEqual(await titles("Won"), [xss]);
  await column("Won").getByText("Total €500.50").waitFor();
  assert.equal(await page.getByRole("button", { name: `Reorder ${xss}` }).count(), 0, "a closed card has no reorder handle");

  // The card menu: "Move to" an Open stage, placed last there.
  await page.getByRole("button", { name: "Actions for Bravo" }).click();
  assert.deepEqual(
    await page.getByRole("menuitem").allTextContents(),
    ["Move to New", "Move to Negotiation", "Close as won…", "Close as lost…"],
  );
  await page.getByRole("menuitem", { name: "Move to Negotiation" }).click();
  await announced("Bravo moved to Negotiation, position 1 of 1.");
  assert.deepEqual(await order(stageId("Negotiation")), ["Bravo"]);

  // Someone else changed Alpha: the optimistic move is rolled back and the board explains and refreshes.
  await newCardInProposal();
  async function newCardInProposal() {
    // Moves Rae's deal into Proposal so Alpha has a neighbour to swap with.
    await grip("Rae's deal").focus();
    await page.keyboard.press("ArrowRight");
    await announced("Rae's deal moved to Proposal, position 1 of 2.");
  }
  assert.deepEqual(await order(stageId("Proposal")), ["Rae's deal", "Alpha"]);
  await admin.query("update deals set version = version + 1 where id = $1", [alpha.id]);
  await grip("Alpha").focus();
  await page.keyboard.press("ArrowUp");
  await page.getByText("This deal changed. The board was refreshed.", { exact: true }).waitFor();
  await announced("Alpha was not moved. This deal changed. The board was refreshed.");
  assert.deepEqual(await order(stageId("Proposal")), ["Rae's deal", "Alpha"], "the stale move changed nothing");
  await page.waitForFunction(() => [...document.querySelectorAll('[aria-label="Proposal deals"] [data-card] a')].map((a) => a.textContent).join("|") === "Rae's deal|Alpha");
  await snap(page, "board-conflict-1440");
  // After the refresh the same move succeeds with the current version.
  await grip("Alpha").focus();
  await page.keyboard.press("ArrowUp");
  await announced("Alpha moved to Proposal, position 1 of 2.");
  assert.deepEqual(await order(stageId("Proposal")), ["Alpha", "Rae's deal"]);

  // AC-SAL-038: the board scrolls inside its region; the page never scrolls sideways.
  for (const width of widths) {
    await page.setViewportSize({ width, height: 800 });
    const { pageOverflow, regionScrolls } = await region.evaluate((el) => ({
      pageOverflow: document.documentElement.scrollWidth - window.innerWidth,
      regionScrolls: el.scrollWidth > el.clientWidth,
    }));
    assert.ok(pageOverflow <= 0, `the page overflows by ${pageOverflow}px at ${width}px`);
    if (width < 1440) assert.ok(regionScrolls, `the board region scrolls sideways at ${width}px`);
    if (width === 320 || width === 1440) await snap(page, `board-scroll-${width}`);
  }
  await page.setViewportSize({ width: 1440, height: 900 });

  // AC-SAL-040: an empty Open column offers "New deal" in that stage.
  await column("New").getByText("No deals in this stage").waitFor();
  await column("New").getByRole("button", { name: "New deal" }).click();
  const form = page.getByRole("dialog").filter({ has: page.getByRole("form", { name: "New deal" }) });
  await form.waitFor();
  assert.match(await chosenIn(form.locator("#deal-stage")), /^New · \d+ %$/);
  await page.keyboard.press("Escape");
  await form.waitFor({ state: "detached" });

  // A board wider than the screen scrolls by itself while a card is held near either edge.
  await page.setViewportSize({ width: 900, height: 900 });
  const moves = [];
  page.on("request", (request) => {
    if (/\/deals\/[^/]+\/(move|reorder)$/.test(request.url())) moves.push(request.url());
  });
  const board = await region.elementHandle();
  const atStart = () => page.waitForFunction((el) => el.scrollLeft === 0, board);
  const atEnd = () => page.waitForFunction((el) => el.scrollLeft >= el.scrollWidth - el.clientWidth - 1, board);
  const scrollBoard = (left) => region.evaluate((el, to) => el.scrollTo({ left: to, behavior: "instant" }), left);
  const card = (id) => page.locator(`[data-card="${id}"] article`);
  const pickUp = async (id) => {
    await card(id).scrollIntoViewIfNeeded();
    const box = await card(id).boundingBox();
    const at = { x: box.x + box.width / 2, y: box.y + 12 };
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    return at;
  };
  const carryTo = (x, y) => page.mouse.move(x, y, { steps: 12 });
  const header = (name) => region.getByRole("heading", { level: 2, name, exact: true });
  const middleOf = async (locator) => {
    const box = await locator.boundingBox();
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };

  await scrollBoard(0);
  let at = await pickUp(alpha.id);
  const view = await region.boundingBox();
  await carryTo(view.x + view.width - 8, at.y);
  await atEnd();
  const lost = await middleOf(page.getByRole("list", { name: "Lost deals" }));
  await carryTo(lost.x, at.y);
  await page.mouse.up();
  await close.waitFor();
  // The drag library swallows clicks for 50 ms after a drop. Its timer started first, so it is over when this one is.
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 50)));
  assert.equal(await close.getByRole("radio", { name: /^Lost/ }).isChecked(), true, "a column that started out of sight takes the drop");
  await close.getByRole("button", { name: "Cancel" }).click();
  await close.waitFor({ state: "detached" });

  // Back to the left edge, and a drop on a column's header.
  await scrollBoard(10_000);
  at = await pickUp(bravo.id);
  await carryTo(view.x + 8, at.y);
  await atStart();
  const newHeader = await middleOf(header("New"));
  await carryTo(newHeader.x, newHeader.y);
  await page.mouse.up();
  await announced("Bravo moved to New, position 1 of 1.");
  assert.deepEqual(await order(stageId("New")), ["Bravo"]);
  await page.waitForFunction(() => !document.querySelector('[aria-busy="true"]'));

  // Escape cancels a drag.
  const sent = moves.length;
  await scrollBoard(0);
  at = await pickUp(bravo.id);
  const proposal = await middleOf(header("Proposal"));
  await carryTo(proposal.x, proposal.y);
  await page.keyboard.press("Escape");
  await page.mouse.up();

  // Released beside the board, over where a scrolled-away column would be: the card stays.
  await scrollBoard(300);
  at = await pickUp(alpha.id);
  await carryTo(view.x - 60, at.y);
  await page.mouse.up();
  await page.waitForTimeout(500);
  assert.equal(moves.length, sent, "neither a cancelled drag nor a drop outside the board sends a move");
  assert.deepEqual(await order(stageId("New")), ["Bravo"]);
  assert.deepEqual(await order(stageId("Proposal")), ["Alpha", "Rae's deal"]);
  await close.waitFor({ state: "detached" });

  // While a move is still saving, a second drag is refused with the reason, and only one request goes out.
  let release;
  const held = new Promise((resolve) => (release = resolve));
  const route = /\/deals\/[^/]+\/(move|reorder)$/;
  await page.route(route, async (request) => {
    await held;
    await request.continue();
  });
  await scrollBoard(0);
  await drag(page, card(bravo.id), header("Proposal"));
  await page.waitForFunction(() => document.querySelector('[aria-label="Proposal deals"]')?.textContent.includes("Bravo"));
  await drag(page, card(alpha.id), header("New"));
  await page.getByText("Still saving the last move. Try again in a moment.", { exact: true }).first().waitFor();
  assert.equal(moves.length, sent + 1);
  release();
  await announced("Bravo moved to Proposal, position 1 of 3.");
  await page.getByText("Still saving the last move. Try again in a moment.", { exact: true }).first().waitFor({ state: "detached" });
  await page.unroute(route);
  assert.deepEqual(await order(stageId("Proposal")), ["Bravo", "Alpha", "Rae's deal"]);
  await page.setViewportSize({ width: 1440, height: 900 });

  // Show more: the first page holds 50 cards; the rest load on request.
  await page.goto(`${web.origin}/w/${ws.id}/deals?view=board&pipeline=${bulk.id}`);
  await page.getByRole("region", { name: "Bulk board" }).waitFor();
  assert.equal(await cards("New").count(), 50);
  await page.getByRole("button", { name: "Show more (2)" }).click();
  await cards("New").nth(51).waitFor();
  assert.equal(await page.getByRole("button", { name: /^(Show more|Loading)/ }).count(), 0, "nothing more to load");
  assert.equal(await cards("New").count(), 52);
  assert.deepEqual((await titles("New")).slice(-2), ["Bulk 51", "Bulk 52"]);

  // 50 consecutive keyboard moves: DOM nodes, listeners and heap after GC, sampled after 10 and after 50 moves.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("HeapProfiler.enable");
  const sample = async () => {
    await cdp.send("HeapProfiler.collectGarbage");
    const counters = await cdp.send("Memory.getDOMCounters");
    const heap = await cdp.send("Runtime.getHeapUsage");
    return { nodes: counters.nodes, listeners: counters.jsEventListeners, heapMb: Math.round((heap.usedSize / 1048576) * 10) / 10 };
  };
  const samples = {};
  await grip("Bulk 01").focus();
  for (let i = 1; i <= 50; i++) {
    const key = i % 2 ? "ArrowDown" : "ArrowUp";
    await page.keyboard.press(key);
    await announced(`Bulk 01 moved to New, position ${i % 2 ? 2 : 1} of 52.`);
    await page.waitForFunction(() => !document.querySelector('[aria-busy="true"]'));
    if (i === 10 || i === 50) samples[i] = await sample();
  }
  console.log(`board memory after 10 and 50 moves: ${JSON.stringify(samples)}`);
  assert.ok(samples[50].nodes <= samples[10].nodes * 1.1, `DOM nodes grew from ${samples[10].nodes} to ${samples[50].nodes}`);
  assert.ok(samples[50].listeners <= samples[10].listeners * 1.1, `listeners grew from ${samples[10].listeners} to ${samples[50].listeners}`);
  assert.ok(samples[50].heapMb <= samples[10].heapMb * 1.25, `heap grew from ${samples[10].heapMb} to ${samples[50].heapMb} MB`);
  assert.deepEqual((await order(stageOf(bulk, "New"))).slice(0, 2), ["Bulk 01", "Bulk 02"]);

  // A Rep sees the board without the owner filter, with only the deals in their scope.
  const repPage = await open(rep);
  await repPage.goto(`${web.origin}/w/${ws.id}/deals?view=board&pipeline=${pipeline.id}`);
  await repPage.getByRole("region", { name: "New business board" }).waitFor();
  assert.equal(await repPage.getByLabel("Owner").count(), 0);
  await repPage.getByRole("button", { name: "Reorder Rae's deal" }).waitFor();
  await snap(repPage, "board-rep-1440");

  assert.deepEqual(dialogs, []);
  assert.deepEqual(errors, []);
});
