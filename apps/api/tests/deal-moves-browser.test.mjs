import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { client, startStack } from "./stack.mjs";
import { startWeb } from "./web-server.mjs";
import { freePort } from "./free-port.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const widths = [320, 375, 768, 1024, 1440];
const xss = "<img src=x onerror=alert(1)>";
const template = [
  { name: "New", category: "OPEN", probability: 10 },
  { name: "Proposal", category: "OPEN", probability: 50 },
  { name: "Won", category: "WON", probability: 100 },
  { name: "Lost", category: "LOST", probability: 0 },
];

// TC-SAL-008 Browser, deal detail (board moves are in board-browser.test.mjs): the Move,
// Close and Reopen dialogs with required markers, client errors before anything is sent, keyboard choice of a stage,
// the loss reason for Lost, the closing amount pre-filled; the detail and history after each change; a stale reopen
// refused with the latest deal shown; an archived deal offers no stage change (D66); a Rep works on their own deal; the
// loss reason with markup shown as text (AC-SAL-039); no sideways page scroll from 320 to 1440 px with a dialog open.
test("TC-SAL-008 move, close and reopen a deal in Chromium", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_deal_moves_ui_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());

  const owner = await user("Sam Lee");
  const rep = await user("Rae Rep");
  const ws = await workspace("Northwind Studio", [{ user: owner, role: "OWNER" }, { user: rep, role: "REP" }]);
  const [, repId] = ws.memberships;
  const pipeline = await call("POST", "/api/v1/workspaces/{workspaceId}/pipelines", {
    path: `/api/v1/workspaces/${ws.id}/pipelines`,
    as: owner,
    body: { name: "New business", stages: template },
  });
  assert.equal(pipeline.status, 201);
  const stageId = (name) => pipeline.body.data.stages.find((s) => s.name === name).id;
  const newDeal = async (as, title, extra = {}) => {
    const res = await call("POST", "/api/v1/workspaces/{workspaceId}/deals", {
      path: `/api/v1/workspaces/${ws.id}/deals`,
      as,
      body: { title, amount: "1200", pipelineId: pipeline.body.data.id, stageId: stageId("New"), ...extra },
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return res.body.data;
  };
  const deal = await newDeal(owner, "Office fit-out");
  const repDeal = await newDeal(rep, "Rep's own deal", { ownerMembershipId: repId });
  const archived = await newDeal(owner, "Archived deal");
  assert.equal(
    (await call("DELETE", "/api/v1/workspaces/{workspaceId}/deals/{dealId}", { path: `/api/v1/workspaces/${ws.id}/deals/${archived.id}?expectedVersion=1`, as: owner })).status,
    204,
  );
  const web = await startWeb(new URL(await app.getUrl()).port);
  cleanup.push(() => web.close());
  process.env.WEB_ORIGIN = web.origin;
  const kinds = async (id) => (await admin.query("select kind from deal_history where deal_id = $1 order by sequence", [id])).rows.map((r) => r.kind);
  const stored = async (id) => (await admin.query("select version, closed_at, closing_amount, lost_reason from deals where id = $1", [id])).rows[0];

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
  async function noOverflow(page, label, shot) {
    for (const width of widths) {
      await page.setViewportSize({ width, height: 800 });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow <= 0, `${label} overflows by ${overflow}px at ${width}px`);
      if (shot && (width === 320 || width === 1440)) await snap(page, `${shot}-${width}`);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  }

  const page = await open(owner);
  await page.goto(`${web.origin}/w/${ws.id}/deals/${deal.id}`);
  await page.getByRole("heading", { level: 1, name: "Office fit-out" }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Reopen…" }).count(), 0, "an open deal offers no reopen");

  // Move: the current stage is not offered; nothing is sent without a choice; arrow keys choose a stage.
  await page.getByRole("button", { name: "Move…" }).click();
  const move = page.getByRole("dialog", { name: "Move deal" });
  await move.waitFor();
  assert.deepEqual(await move.getByRole("radio").evaluateAll((radios) => radios.map((r) => r.labels[0].textContent)), ["Proposal50 % win probability"]);
  await noOverflow(page, "move dialog", "deal-move-dialog");
  await move.getByRole("radio", { name: /Proposal/ }).focus();
  await page.keyboard.press("Space");
  assert.equal(await move.getByRole("radio", { name: /Proposal/ }).isChecked(), true);
  await move.getByRole("button", { name: "Move deal" }).click();
  await move.waitFor({ state: "detached" });
  await page.getByRole("status").filter({ hasText: "Deal moved to Proposal." }).waitFor();
  assert.deepEqual(await kinds(deal.id), ["CREATED", "STAGE_CHANGED"]);

  // Close as Lost: a reason is required, the amount must be valid; nothing is sent until both are.
  await page.getByRole("button", { name: "Close…" }).click();
  const close = page.getByRole("dialog", { name: "Close deal" });
  await close.waitFor();
  assert.equal(await close.getByLabel(/^Closing amount/).inputValue(), "1200.00", "the closing amount starts at the deal amount");
  await close.getByRole("button", { name: "Close deal" }).click();
  await close.getByText("Choose Won or Lost.").waitFor();
  await close.getByRole("radio", { name: /^Lost/ }).check();
  await close.getByLabel("Loss reason").waitFor();
  assert.match(await close.getByText("Loss reason").getAttribute("class"), /label-required/);
  await close.getByLabel(/^Closing amount/).fill("1,000");
  await close.getByRole("button", { name: "Close deal" }).click();
  await close.getByText(/^Enter an amount from 0/).waitFor();
  await close.getByText("Enter a reason of up to 500 characters.").waitFor();
  assert.equal(await close.getByLabel(/^Closing amount/).getAttribute("aria-invalid"), "true");
  assert.equal((await stored(deal.id)).version, 2, "nothing is sent while a field is invalid");
  await close.getByLabel(/^Closing amount/).fill("1000");
  const reason = `${xss}\nChose a cheaper supplier.`;
  await close.getByLabel("Loss reason").fill(reason);
  await close.getByText(`${Array.from(reason).length} / 500`).waitFor();
  await noOverflow(page, "close dialog", "deal-close-dialog");
  await close.getByRole("button", { name: "Close deal" }).click();
  await close.waitFor({ state: "detached" });
  await page.getByRole("status").filter({ hasText: "Deal closed as lost." }).waitFor();
  // A closing stage named after its outcome is not named twice.
  await page.getByText("Lost", { exact: true }).first().waitFor();
  assert.equal(await page.getByText("Lost · Lost").count(), 0);
  await page.getByText("€1,000.00").first().waitFor();
  await page.getByText("Chose a cheaper supplier.").waitFor();
  assert.equal(await page.locator("img[src=x]").count(), 0, "markup is never rendered");
  assert.equal(await page.getByRole("button", { name: "Move…" }).count(), 0, "a closed deal offers no move");
  assert.equal(await page.getByRole("button", { name: "Close…" }).count(), 0);
  const lost = await stored(deal.id);
  assert.deepEqual([lost.closing_amount, lost.lost_reason], ["1000.00", `${xss}\nChose a cheaper supplier.`]);
  await noOverflow(page, "closed deal", "deal-closed-lost");

  // History: the Lost entry with its closing amount and reason, as text.
  await page.getByRole("tab", { name: "History" }).click();
  const history = page.getByRole("tabpanel");
  await history.getByText("Lost", { exact: true }).waitFor();
  await history.getByText("Proposal → Lost · 0 %").waitFor();
  await history.getByText(/closed at €1,000\.00/).waitFor();
  await history.getByText(/Chose a cheaper supplier\./).waitFor();
  assert.equal(await page.locator("img[src=x]").count(), 0);
  await snap(page, "deal-history-lost-1440");
  await page.getByRole("tab", { name: "Overview" }).click();

  // Someone else reopened the deal meanwhile: the stale reopen is refused and the latest deal is shown.
  // (The API now accepts only the browser's Origin, so the other change is made in SQL, as a reopen would make it.)
  await admin.query(
    "update deals set stage_id = $2, closed_at = null, closing_amount = null, lost_reason = null, version = version + 1 where id = $1",
    [deal.id, stageId("New")],
  );
  await page.getByRole("button", { name: "Reopen…" }).click();
  const reopen = page.getByRole("dialog", { name: "Reopen deal" });
  await reopen.getByRole("radio", { name: /Proposal/ }).check();
  await reopen.getByRole("button", { name: "Reopen deal" }).click();
  await reopen.getByText("Someone else changed this deal. Your changes were not saved. The latest version is shown.").waitFor();
  await snap(page, "deal-reopen-conflict-1440");
  assert.deepEqual(await kinds(deal.id), ["CREATED", "STAGE_CHANGED", "LOST"], "the stale reopen wrote nothing");
  // The deal is open now, so the dialog offers nothing to repeat; it only explains.
  await reopen.getByRole("radio").first().waitFor({ state: "detached" });
  assert.equal(await reopen.getByRole("button", { name: "Reopen deal" }).count(), 0);
  await reopen.getByRole("button", { name: "Back to deal" }).click();
  await page.getByRole("button", { name: "Close…" }).waitFor();

  // Close as Won with the pre-filled amount, then reopen into an Open stage.
  await page.getByRole("button", { name: "Close…" }).click();
  await close.getByRole("radio", { name: /^Won/ }).check();
  assert.equal(await close.getByLabel("Loss reason").count(), 0, "a Won close asks for no reason");
  await close.getByRole("button", { name: "Close deal" }).click();
  await page.getByRole("status").filter({ hasText: "Deal closed as won." }).waitFor();
  assert.deepEqual(
    (await admin.query("select type from outbox_events where type <> 'sales.deal-assigned' and payload->>'dealId' = $1 order by type", [deal.id])).rows.map((row) => row.type),
    ["created", "lost", "stage-changed", "stage-changed", "stage-changed", "won"].map((name) => `sales.deal-${name}`),
    "one event for each thing that happened, and a won deal once",
  );
  await page.getByRole("button", { name: "Reopen…" }).click();
  await reopen.getByRole("radio", { name: /New/ }).check();
  await noOverflow(page, "reopen dialog", "deal-reopen-dialog");
  await reopen.getByRole("button", { name: "Reopen deal" }).click();
  await page.getByRole("status").filter({ hasText: "Deal reopened in New." }).waitFor();
  assert.deepEqual(await kinds(deal.id), ["CREATED", "STAGE_CHANGED", "LOST", "WON", "REOPENED"]);
  assert.equal((await stored(deal.id)).closed_at, null);

  // D66: an archived deal offers no stage change until it is restored.
  await page.goto(`${web.origin}/w/${ws.id}/deals/${archived.id}`);
  await page.getByText("This deal is archived.").waitFor();
  for (const name of ["Move…", "Close…", "Reopen…"]) assert.equal(await page.getByRole("button", { name }).count(), 0);

  // A Rep moves and closes their own deal.
  const repPage = await open(rep);
  await repPage.goto(`${web.origin}/w/${ws.id}/deals/${repDeal.id}`);
  await repPage.getByRole("button", { name: "Close…" }).click();
  const repClose = repPage.getByRole("dialog", { name: "Close deal" });
  await repClose.getByRole("radio", { name: /^Won/ }).check();
  await repClose.getByLabel(/^Closing amount/).fill("1150.5");
  await repClose.getByRole("button", { name: "Close deal" }).click();
  await repPage.getByRole("status").filter({ hasText: "Deal closed as won." }).waitFor();
  await repPage.getByText("€1,150.50").first().waitFor();
  await noOverflow(repPage, "rep closed deal", "deal-closed-won-rep");

  assert.deepEqual(dialogs, []);
  assert.deepEqual(errors, []);
});
