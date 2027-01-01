import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { startConsole } from "./operator-stack.mjs";
import { drawLate, hasFocus, settled } from "./ui-ready.mjs";
import { startWeb } from "./web-server.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const widths = [390, 768, 1024, 1440];

// TC-OPS-017 and TC-OPS-020 in Chromium: the console's tickets, and Contact support in the CRM. Rules are tested in operator-tickets.
test("TC-OPS-020 support tickets in the platform admin and in the CRM", async (t) => {
  const { app, admin, adminOrigin, operator, user, workspace, cleanup } = await startConsole(t, "folio_operator_tickets_ui_test", { web: true });
  const web = await startWeb(new URL(await app.getUrl()).port);
  cleanup.push(() => web.close());
  process.env.WEB_ORIGIN = web.origin;
  const chrome = await chromium.launch();
  cleanup.push(() => chrome.close());
  const problems = [];
  async function open(cookies) {
    const context = await chrome.newContext({ viewport: { width: 1440, height: 900 }, locale: "en-GB", reducedMotion: "reduce" });
    context.setDefaultTimeout(10_000);
    await context.addCookies(cookies);
    const page = await context.newPage();
    page.on("pageerror", (error) => problems.push(String(error)));
    page.on("console", (message) => /Content Security Policy|hydrat|unique "key"/i.test(message.text()) && problems.push(message.text()));
    return page;
  }
  const console_ = (who) => open([...who.jar].map(([name, value]) => ({ name, value, url: adminOrigin })));
  const crm = (who) => open([{ name: "folio_access", value: who.cookie.split("=")[1], url: web.origin, httpOnly: true, sameSite: "Lax" }]);
  const go = (page, path) => page.goto(adminOrigin + path);
  const row = (page, name) => page.locator("tbody tr").filter({ hasText: name });
  const button = (page, name) => page.getByRole("button", { name, exact: true });
  const field = (page, name) => page.getByRole("textbox", { name });
  const dialogOf = (page) => page.getByRole("dialog");
  const picture = async (page, name) => shots && page.screenshot({ path: join(shots, `${name}.png`), fullPage: true });
  async function everyWidth(page, name) {
    for (const width of widths) {
      await page.setViewportSize({ width, height: 900 });
      await settled(page.locator("main"));
      const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      await picture(page, `${name}-${width}`);
      assert.ok(over <= 0, `${name} is ${over}px too wide at ${width}`);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  }
  const devon = await operator("Support Admin", "Devon Blake");
  await operator("Support Admin", "Sam Ortiz");
  const viewer = await operator("Read-only Admin", "Theo Marsh");
  const writer = await operator("Read-only Admin", "Wim Writer");
  await admin.query("with r as (insert into operator_roles (name, description, permissions) values ('Writer', 'Emails only', '{content.view}') returning id) update operators set role_id = (select id from r) where id = $1", [writer.id]);
  const [ann, bob] = [await user("Ann Owner"), await user("Bob Rep")];
  const north = await workspace("Northwind Studio", [{ user: ann, role: "OWNER" }, { user: bob, role: "REP" }]);
  const support = (id = "") => `${web.origin}/w/${north.id}/support${id && `/${id}`}`;
  const failure = (status, code) => (route) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify({ error: { code, message: "x", requestId: "req-support-1" } }) });
  const stored = async (subject) => (await admin.query("select * from support_requests where subject = $1", [subject])).rows[0];
  const page = await console_(devon);
  const member = await crm(bob);
  await drawLate(member);
  const requests = member.getByRole("table", { name: "Support requests" });

  /** Moves with Tab until the wanted control has the focus; it must be within reach. */
  async function tabTo(on, target, presses = 60) {
    for (let n = 0; n < presses; n += 1) {
      if (await target.evaluate((node) => node === document.activeElement).catch(() => false)) return;
      await on.keyboard.press("Tab");
    }
    assert.fail(`the keyboard never reaches ${target}`);
  }

  await t.test("empty lists say what they are for, on both sides", async () => {
    await go(page, "/overview");
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Customer Support" }).click();
    await page.getByText("No tickets yet").waitFor();
    await member.goto(support());
    await member.getByRole("heading", { name: "No requests yet" }).waitFor();
    await everyWidth(member, "crm-support-empty");
  });

  for (const width of [390, 1440]) {
    await t.test(`AC-OPS-088 a member writes, reads and answers with the keyboard alone at ${width} px`, async () => {
      const subject = `Keyboard at ${width}`;
      await member.setViewportSize({ width, height: 900 });
      await member.goto(`${web.origin}/w/${north.id}/notifications`);
      await member.getByRole("heading", { name: "Notifications" }).waitFor();
      await tabTo(member, member.getByRole("button", { name: "Help" }));
      await member.keyboard.press("Enter");
      await member.locator('[role="menuitem"]:focus').filter({ hasText: "Contact support" }).waitFor();
      await member.keyboard.press("Enter");
      await dialogOf(member).waitFor();
      await tabTo(member, dialogOf(member).getByRole("button", { name: "Send" }));
      await member.keyboard.press("Enter");
      await dialogOf(member).getByText("Choose what it is about.").waitFor();
      await dialogOf(member).getByText("Enter a subject.").waitFor();
      await dialogOf(member).getByText("Enter your message.").waitFor();
      assert.equal(await member.evaluate(() => document.activeElement.id), "support-category", "the first wrong field has the focus");
      await picture(member, `crm-support-errors-${width}`);
      await member.keyboard.press("Enter");
      await member.locator('[role="option"]:focus').waitFor();
      // The list moves the focus a moment after the key, as it does for a person.
      for (const name of ["Something isn’t working", "How do I…"]) {
        await member.keyboard.press("ArrowDown");
        await member.locator('[role="option"]:focus').filter({ hasText: name }).waitFor();
      }
      await member.keyboard.press("Enter");
      await member.getByRole("option").first().waitFor({ state: "detached" });
      assert.ok(await hasFocus(member.locator("#support-category")), "a closed list gives the focus back");
      await tabTo(member, field(member, "Subject"));
      await member.keyboard.type(subject);
      await member.keyboard.press("Tab");
      await member.keyboard.type("First line");
      await member.keyboard.press("Enter");
      await member.keyboard.type("Second line");
      await picture(member, `crm-support-dialog-${width}`);
      await member.keyboard.press("Tab");
      await tabTo(member, dialogOf(member).getByRole("button", { name: "Send" }));
      await member.keyboard.press("Enter");
      await member.getByText(/^Sent as FS-\d+\./).waitFor();
      await dialogOf(member).waitFor({ state: "detached" });
      const row_ = await stored(subject);
      assert.equal(row_.category, "HOW_TO");

      await tabTo(member, member.getByRole("button", { name: "Help" }));
      await member.keyboard.press("Enter");
      await member.locator('[role="menuitem"]:focus').filter({ hasText: "Contact support" }).waitFor();
      await member.keyboard.press("ArrowDown");
      await member.locator('[role="menuitem"]:focus').filter({ hasText: "Your requests" }).waitFor();
      await member.keyboard.press("Enter");
      await member.waitForURL(support());
      await tabTo(member, requests.getByRole("link", { name: subject }));
      await member.keyboard.press("Enter");
      await member.waitForURL(support(row_.id));
      await member.getByText("First line\nSecond line").waitFor();
      await tabTo(member, field(member, "Add a message"));
      await member.keyboard.type("One more thing");
      await member.keyboard.press("Tab");
      await member.keyboard.press("Enter");
      await member.getByRole("list", { name: "Messages" }).getByText("One more thing").waitFor();
      await tabTo(member, member.getByRole("button", { name: "It’s solved" }));
      await member.keyboard.press("Enter");
      await member.getByText("This request is solved.").waitFor();
      assert.ok(await hasFocus(member.getByText("This request is solved.")), "the pressed button is gone, so what it did has the focus");
      await tabTo(member, member.getByRole("button", { name: "Write again" }));
      await member.keyboard.press("Enter");
      await member.getByRole("form", { name: "Answer" }).waitFor();
      assert.equal(await member.evaluate(() => document.activeElement.id), "support-answer");
      await member.keyboard.type("It came back");
      await member.keyboard.press("Tab");
      await member.keyboard.press("Enter");
      await member.getByRole("list", { name: "Messages" }).getByText("It came back").waitFor();
      assert.equal((await stored(subject)).status, "OPEN");
    });
  }
  await member.setViewportSize({ width: 1440, height: 900 });

  await t.test("what was typed survives a failure, and closing by accident asks first", async () => {
    await member.goto(support());
    await button(member, "New request").click();
    await dialogOf(member).getByLabel("What is it about?").click();
    await member.getByRole("option", { name: "Something isn’t working" }).click();
    await field(member, "Subject").fill("Quote PDF shows the old address");
    await field(member, "Message").fill("x".repeat(2001));
    await button(member, "Send").click();
    await dialogOf(member).getByText("Use up to 2,000 characters.").waitFor();
    await field(member, "Message").fill("We moved.\n\nThe PDF still has <b>the old street</b>.");
    await member.route("**/support-requests", failure(503, "UNAVAILABLE"), { times: 1 });
    await button(member, "Send").click();
    await dialogOf(member).getByText("The service is temporarily unavailable. Try again in a moment.").waitFor();
    await dialogOf(member).getByText("req-support-1").waitFor();
    await member.route("**/support-requests", failure(429, "RATE_LIMITED"), { times: 1 });
    await button(member, "Send").click();
    await dialogOf(member).getByText(/You have written a lot in the last hour/).waitFor();
    await member.keyboard.press("Escape");
    await member.getByRole("alertdialog").getByRole("button", { name: "Keep editing" }).click();
    assert.equal(await field(member, "Subject").inputValue(), "Quote PDF shows the old address");
    await button(member, "Send").dblclick();
    await member.getByText(/^Sent as FS-\d+$/).waitFor();
    const { rows } = await admin.query("select 1 from support_requests where subject = 'Quote PDF shows the old address'");
    assert.equal(rows.length, 1, "pressing twice sends once");
    await requests.getByRole("row").filter({ hasText: "Quote PDF" }).getByText("With Folio").waitFor();
    await everyWidth(member, "crm-support");
  });

  await t.test("the console lists tickets, counts them in the menu and gives one to whoever takes it", async () => {
    await go(page, "/support");
    await row(page, "Quote PDF").waitFor();
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Customer Support, 3 open tickets" }).waitFor();
    await everyWidth(page, "support-tickets");
    const last = await page.getByRole("columnheader", { name: "Updated" }).boundingBox();
    assert.ok(last.x + last.width <= 1440, "every column is in view");
    await row(page, "Quote PDF").getByRole("button").last().click();
    await page.getByRole("menuitem", { name: "Assign to me" }).click();
    await page.getByText("Assigned to you", { exact: true }).waitFor();
    await row(page, "Quote PDF").getByText("Devon Blake").waitFor();
    await page.getByRole("region", { name: "Tickets now" }).getByRole("link", { name: /Unassigned/ }).click();
    await row(page, "Keyboard at 390").waitFor();
    await row(page, "Quote PDF").waitFor({ state: "detached" });
  });

  const ticketOf = async () => (await stored("Quote PDF shows the old address")).id;
  const form = page.getByRole("form", { name: "Write in this ticket" });
  await t.test("AC-OPS-085 AC-OPS-086 an answer and a note: the draft stays, colours tell them apart, and only the answer arrives", async () => {
    await go(page, "/support");
    await row(page, "Quote PDF").getByRole("link").first().click();
    await page.getByRole("heading", { name: "Quote PDF shows the old address" }).waitFor();
    await page.getByText("The PDF still has <b>the old street</b>.").waitFor();
    await button(page, "Send reply").click();
    await form.getByText("Enter your reply.").waitFor();
    await field(page, "Reply").fill("x".repeat(2001));
    await button(page, "Send reply").click();
    await form.getByText("Use up to 2,000 characters. This is 2,001.").waitFor();
    await field(page, "Reply").fill("They were promised a refund.");
    await page.getByRole("button", { name: "Internal note" }).click();
    assert.equal(await field(page, "Note").inputValue(), "They were promised a refund.", "the draft stays");
    await form.getByText("Only Folio’s administrators see this.").waitFor();
    await button(page, "Add note").click();
    await page.getByText("Note added", { exact: true }).waitFor();
    const thread = page.getByRole("list", { name: "Conversation" });
    await thread.getByText("They were promised a refund.").waitFor();
    await page.getByRole("button", { name: "Reply to customer" }).click();
    await field(page, "Reply").fill("Create a new version of the quote.\nIt will show the new address.");
    await page.route("**/replies", failure(503, "UNAVAILABLE"), { times: 1 });
    await button(page, "Send reply").click();
    await form.getByText(/The service did not answer as expected/).waitFor();
    assert.match(await field(page, "Reply").inputValue(), /new version/, "nothing typed is lost");
    await button(page, "Send reply").dblclick();
    await page.getByText("Reply sent", { exact: true }).waitFor();
    assert.equal(await thread.getByText("Create a new version of the quote.").count(), 1);
    await page.locator("main").getByText("Waiting on customer", { exact: true }).first().waitFor();
    const colours = await thread.locator(".bubble").evaluateAll((nodes) => nodes.map((node) => getComputedStyle(node).backgroundColor));
    assert.equal(new Set(colours).size, 3, `customer, note and answer look different: ${colours}`);
    await everyWidth(page, "support-ticket");
    await page.getByRole("button", { name: "Internal note" }).click();
    await field(page, "Note").fill("Half a thought");
    await picture(page, "support-ticket-note");

    await member.goto(support(await ticketOf()));
    await member.getByText("Devon, Folio support").waitFor();
    await member.getByText("Create a new version of the quote.").waitFor();
    await member.getByText("Answered", { exact: true }).waitFor();
    for (const hidden of ["refund", "Blake", "Internal"]) assert.equal(await member.getByText(hidden).count(), 0, hidden);
    await field(member, "Your answer").waitFor();
    await everyWidth(member, "crm-support-request");
  });

  await t.test("leaving with half a note asks first", async () => {
    await page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("link", { name: "Customer Support" }).click();
    await dialogOf(page).getByText("Leave without saving?").waitFor();
    await button(page, "Cancel").click();
    assert.equal(await field(page, "Note").inputValue(), "Half a thought");
    await field(page, "Note").fill("");
  });

  await t.test("status, priority and assignee are saved together, and a change of somebody else is not overwritten", async () => {
    const panel = page.getByRole("form", { name: "Ticket", exact: true });
    assert.ok(await button(page, "Save changes").isDisabled());
    await panel.getByLabel("Priority").selectOption({ label: "Urgent" });
    await panel.getByLabel("Assigned to").selectOption({ label: "Sam Ortiz" });
    await button(page, "Undo").click();
    assert.equal(await panel.getByLabel("Priority").inputValue(), "NORMAL");
    await panel.getByLabel("Priority").selectOption({ label: "Urgent" });
    await admin.query("update support_requests set version = version + 1, status = 'ON_HOLD' where id = $1", [await ticketOf()]);
    await button(page, "Save changes").click();
    await panel.getByText(/This ticket was changed meanwhile/).waitFor();
    await page.locator("main").getByText("On hold", { exact: true }).first().waitFor();
    assert.equal(await panel.getByLabel("Priority").inputValue(), "URGENT", "the choice stays");
    await panel.getByLabel("Assigned to").selectOption({ label: "Sam Ortiz" });
    await button(page, "Save changes").click();
    await page.getByText("Ticket changed", { exact: true }).waitFor();
    await page.getByText("Priority Normal → Urgent, assigned to Sam Ortiz").waitFor();
    await button(page, "Mark solved").click();
    await page.getByText("Ticket solved", { exact: true }).waitFor();
    await button(page, "Reopen").waitFor();
    await member.reload();
    await member.getByText("This request is solved.").waitFor();
    await everyWidth(member, "crm-support-solved");
    await button(page, "Reopen").click();
    await page.getByText("Ticket reopened", { exact: true }).waitFor();
    await button(page, "Mark solved").waitFor();
  });

  await t.test("someone who left gets no email, and the page says so", async () => {
    await admin.query("update workspace_memberships set status = 'DEACTIVATED', deactivated_at = now() where id = $1", [north.memberships[1]]);
    await page.reload();
    await page.getByText("Bob Rep has left this business and gets no email.").waitFor();
    await picture(page, "support-ticket-left");
    await admin.query("update workspace_memberships set status = 'ACTIVE', deactivated_at = null where id = $1", [north.memberships[1]]);
  });

  await t.test("a viewer reads and writes nothing; a role without the right has no way in", async () => {
    const reader = await console_(viewer);
    await go(reader, `/support/${await ticketOf()}`);
    await reader.getByText("Your role can read tickets, not answer them.").waitFor();
    for (const name of ["Mark solved", "Save changes", "Send reply"]) assert.equal(await button(reader, name).count(), 0, name);
    await picture(reader, "support-ticket-viewer");
    await go(reader, "/support/00000000-0000-4000-8000-000000000000");
    await reader.getByRole("heading", { name: "Ticket not found" }).waitFor();
    const other = await console_(writer);
    await go(other, "/support");
    await other.getByRole("heading", { name: "Access denied" }).waitFor();
    assert.equal(await other.getByRole("link", { name: "Customer Support" }).count(), 0);
  });

  await t.test("the search and the overview lead to tickets", async () => {
    await go(page, "/overview");
    await page.locator("main").getByRole("link", { name: /unassigned tickets/ }).waitFor();
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await page.getByRole("combobox", { name: "Search" }).fill((await stored("Quote PDF shows the old address")).number.toString());
    await page.getByRole("option", { name: /Quote PDF/ }).click();
    await page.waitForURL(/\/support\/[0-9a-f-]+$/);
  });

  await t.test("lists and pages that do not load can be tried again", async () => {
    const other = await console_(devon);
    await other.route("**/operator/ticket*", (route) => route.abort());
    await go(other, "/support");
    await other.getByRole("heading", { name: "This did not load" }).waitFor();
    await picture(other, "support-tickets-failed");
    await other.unroute("**/operator/ticket*");
    await other.locator(".state").getByRole("button", { name: "Try again" }).click();
    await row(other, "Quote PDF").waitFor();

    await member.route("**/support-requests*", failure(503, "UNAVAILABLE"));
    await member.goto(support());
    await member.locator("main").getByText("The service is temporarily unavailable. Try again in a moment.").waitFor();
    await member.unroute("**/support-requests*");
    await button(member, "Try again").click();
    await requests.waitFor();
    const owner = await crm(ann);
    await owner.goto(support());
    await owner.getByRole("table", { name: "Support requests" }).getByText("Quote PDF shows the old address").waitFor();
    const { rows: [mine] } = await admin.query("insert into support_requests (workspace_id, requester_membership_id, last_membership_id, category, subject) values ($1, $2, $2, 'OTHER', 'Only for Owners') returning id", [north.id, north.memberships[0]]);
    await member.goto(support(mine.id));
    await member.getByRole("heading", { name: "This request is not available" }).waitFor();
    await member.goto(support("nonsense"));
    await member.getByRole("heading", { name: "This request is not available" }).waitFor();
  });

  await t.test("no page reported an error of its own", () => assert.deepEqual(problems, []));
});
