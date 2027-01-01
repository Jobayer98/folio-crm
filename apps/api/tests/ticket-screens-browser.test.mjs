import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { chosen } from "./combobox.mjs";
import { chosenIn } from "./controls.mjs";
import { ticketPages } from "./ticket-pages.mjs";
import { startTickets, T } from "./ticket-stack.mjs";
import { focusWithin, hasFocus } from "./ui-ready.mjs";

const LIST = "**/api/v1/workspaces/*/tickets?*";
const ONE = /\/api\/v1\/workspaces\/[^/]+\/tickets\/[^/?]+$/;
const SETTINGS = "**/api/v1/workspaces/*/support/settings";
const widths = [1440, 390];

// The ticket queue, a ticket and the support settings in Chromium, with what each shows while it loads, when there is
// nothing, when a request fails and with data, on a desktop and a phone. Whatever a person does here is done with keys.
test("TC-SUP-004 AC-SUP-009 AC-SUP-012 the support screens in Chromium", async (t) => {
  const stack = await startTickets(t, "folio_ticket_screens_test");
  const { people, members, teams, contact, ask, ok, create, change, row } = stack;
  const { Olive, Mina, Rae, Sol } = people;
  const rita = await contact("Rita", members.Rae);

  const { errors, open, at, snap, fits, hold, fail, until, tabTo, press, type, pick, search, select, toast, queue, subjects } = await ticketPages(stack);

  for (const width of widths) {
    await t.test(`AC-SUP-012 the queue at ${width} px loads, is empty, fails and recovers`, async (t) => {
      const page = await open(t, Sol, width);
      const release = await hold(page, LIST);
      await page.goto(at("/tickets"));
      await page.getByRole("status").filter({ hasText: "Loading tickets" }).waitFor();
      assert.equal(await page.getByRole("heading", { name: "No open tickets" }).count(), 0, "loading is not empty");
      assert.equal(await page.getByText("Rows per page").count(), 0, "nothing is announced that the queue does not have");
      await fits(page);
      await snap(page, `queue-loading-${width}`);
      release();
      await page.getByRole("heading", { name: "No open tickets" }).waitFor();
      await fits(page);
      await snap(page, `queue-empty-${width}`);
      await page.unroute(LIST);

      const mend = await fail(page, LIST, "req-queue");
      await page.reload();
      const alert = page.getByRole("main").getByRole("alert");
      await alert.filter({ hasText: "req-queue" }).waitFor();
      assert.equal(await page.getByRole("heading", { name: "No open tickets" }).count(), 0, "a failure is not empty");
      await fits(page);
      await snap(page, `queue-error-${width}`);
      await mend();
      await press(page, page.getByRole("button", { name: "Try again" }));
      await page.getByRole("heading", { name: "No open tickets" }).waitFor();
      assert.equal(await alert.count(), 0);
    });

    await t.test(`AC-SUP-012 the support settings at ${width} px load, fail and recover`, async (t) => {
      const page = await open(t, Olive, width);
      const release = await hold(page, SETTINGS);
      await page.goto(at("/settings/support"));
      await page.getByRole("status").filter({ hasText: "Loading support settings" }).waitFor();
      await fits(page);
      release();
      const urgent = page.getByLabel("Urgent: First reply");
      await urgent.waitFor();
      assert.equal(await urgent.inputValue(), "", "no target is set for the workspace");
      await page.getByText("No closed days yet.").waitFor();
      await fits(page);
      await snap(page, `settings-${width}`);
      await page.unroute(SETTINGS);

      const mend = await fail(page, SETTINGS, "req-settings");
      await page.reload();
      await page.getByRole("main").getByRole("alert").filter({ hasText: "req-settings" }).waitFor();
      assert.equal(await urgent.count(), 0);
      await fits(page);
      await mend();
      await press(page, page.getByRole("button", { name: "Try again" }));
      await urgent.waitFor();
    });
  }

  await t.test("AC-SUP-011 the settings are no page for a Manager or a Rep", async (t) => {
    for (const who of [Mina, Rae]) {
      const page = await open(t, who);
      let asked = 0;
      page.on("request", (request) => {
        if (request.url().endsWith("/support/settings")) asked += 1;
      });
      await page.goto(at("/settings/support"));
      await page.getByRole("heading", { name: "Page not found" }).waitFor();
      assert.equal(asked, 0);
    }
  });

  await t.test("AC-SUP-012 an owner sets targets, hours and a closed day by keyboard", async (t) => {
    const page = await open(t, Olive);
    await page.goto(at("/settings/support"));
    const reply = (priority) => page.getByLabel(`${priority}: First reply`);
    await reply("Urgent").waitFor();
    const targets = page.getByRole("form", { name: /targets/i });
    const hours = page.getByRole("form", { name: /hours/i });
    assert.ok(await targets.getByRole("button", { name: "Save changes" }).isDisabled(), "nothing to save yet");

    await tabTo(page, reply("Urgent"));
    await page.keyboard.type("soon");
    await page.keyboard.press("Enter");
    await targets.getByText("Use hours and minutes, such as 4 h or 1 h 30 min.").waitFor();
    assert.ok(await hasFocus(reply("Urgent")), "the field to correct has the focus");
    assert.equal(await reply("Urgent").getAttribute("aria-invalid"), "true");
    const solution = (priority) => targets.locator(`#target-${priority}-resolution`);
    await type(page, reply("Urgent"), "1 h");
    await type(page, solution("URGENT"), "2h");
    await type(page, reply("High"), "120 min");
    await type(page, solution("HIGH"), "4 h");
    await type(page, reply("Normal"), "4 h");
    await type(page, solution("NORMAL"), "8 h");
    await page.keyboard.press("Enter");
    await toast(page, "Targets saved.");
    await page.getByText("Targets don't count yet.").waitFor();
    assert.equal(await reply("High").inputValue(), "2 h");

    // Each day is open from midnight to midnight, so the order of the queue does not depend on when this runs.
    for (const [index, day] of ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"].entries()) {
      await press(page, hours.getByRole("checkbox", { name: day }), "Space");
      await page.getByLabel(`${day} opens at`).waitFor();
      if (index === 0) {
        await type(page, page.getByLabel("Monday opens at"), "5:00 PM");
        await type(page, page.getByLabel("Monday closes at"), "9:00 AM");
        await page.keyboard.press("Enter");
        await hours.getByText("The day must end after it starts.").waitFor();
        assert.ok(await hasFocus(page.getByLabel("Monday closes at")));
        await type(page, page.getByLabel("Monday opens at"), "12:00 AM");
        await type(page, page.getByLabel("Monday closes at"), "12:00 AM");
      }
    }
    const date = hours.getByLabel("Date", { exact: true });
    await type(page, date, "2027-02-30");
    await page.keyboard.press("Enter");
    await hours.getByText("Enter a date as YYYY-MM-DD.").waitFor();
    await type(page, date, "2099-12-25");
    await page.keyboard.press("Enter");
    await until(() => hours.getByRole("list", { name: "Closed days" }).getByRole("listitem").count(), 1);
    await press(page, hours.getByRole("button", { name: "Save changes" }));
    await toast(page, "Business hours saved.");
    await page.getByText("Targets don't count yet.").waitFor({ state: "detached" });
    await snap(page, "settings-saved");

    const saved = ok(await ask(Olive, "GET", T.settings));
    assert.deepEqual(Object.fromEntries(saved.policy.targets.map((one) => [one.priority, [one.firstResponseMinutes, one.resolutionMinutes]])), {
      URGENT: [60, 120],
      HIGH: [120, 240],
      NORMAL: [240, 480],
      LOW: [null, null],
    });
    assert.deepEqual(saved.businessHours.days, [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, startMinute: 0, endMinute: 1440 })));
    assert.deepEqual(saved.businessHours.holidays, ["2099-12-25"]);
  });

  // Made in an order that is none of those the queue offers but the oldest first.
  const made = {};
  const ticket = async (key, subject, fields) => {
    made[key] = await create(Olive, { subject, requesterContactId: rita, ...fields });
  };
  await ticket("normal", "How to add a colleague", { priority: "NORMAL", assigneeMembershipId: members.Rae });
  await ticket("low", "Another logo colour", { priority: "LOW", assigneeMembershipId: members.Otto, teamId: teams.south });
  await ticket("urgent", "Payment page is down", { priority: "URGENT", assigneeMembershipId: members.Rae, teamId: teams.north });
  await ticket("high", "Invoice has the wrong address", { priority: "HIGH", assigneeMembershipId: null, teamId: teams.north });
  await ticket("resolved", "Password was reset", { assigneeMembershipId: members.Rae });
  ok(await change(Olive, made.resolved.id, { status: "RESOLVED" }));
  await ticket("closed", "Old question", { assigneeMembershipId: members.Rae });
  ok(await change(Olive, made.closed.id, { status: "RESOLVED" }));
  ok(await change(Olive, made.closed.id, { status: "CLOSED" }));
  const { normal, low, urgent, high, resolved, closed } = Object.fromEntries(Object.entries(made).map(([key, one]) => [key, one.subject]));

  await t.test("AC-SUP-009 the queue goes by time left and filters by status, priority, assignee and team, by keyboard", async (t) => {
    const page = await open(t, Olive);
    await page.goto(at("/tickets?view=open"));
    await until(() => subjects(page), [urgent, high, normal, low]);
    await page.getByText("Showing 4 of 4").waitFor();
    assert.equal(await chosenIn(select(page, "Order")), "Least time left first");
    const targetOf = (subject) => queue(page).getByRole("row").filter({ hasText: subject }).getByRole("cell").nth(3).textContent();
    assert.match(await targetOf(urgent), /^Reply: (1 h|\d+ min) left$/);
    assert.match(await targetOf(low), /No target/);
    await snap(page, "queue-1440");

    await pick(page, select(page, "Order"), "Newest first");
    await until(() => subjects(page), [high, urgent, low, normal]);
    await pick(page, select(page, "Order"), "Oldest first");
    await until(() => subjects(page), [normal, low, urgent, high]);
    await pick(page, select(page, "Order"), "Most urgent first");
    await until(() => subjects(page), [urgent, high, normal, low]);
    await pick(page, select(page, "Order"), "Least time left first");

    await pick(page, select(page, "Priority"), "High");
    await until(() => subjects(page), [high]);
    await page.reload();
    await until(() => subjects(page), [high]);
    assert.equal(await chosenIn(select(page, "Priority")), "High", "the address keeps the filter");
    await pick(page, select(page, "Priority"), "Any priority");

    await pick(page, select(page, "Team"), "South");
    await until(() => subjects(page), [low]);
    await pick(page, select(page, "Team"), "Any team");
    await search(page, page, "Assignee", /^Rae/);
    await until(() => subjects(page), [urgent, normal]);
    await search(page, page, "Assignee", /^Unassigned/);
    await until(() => subjects(page), [high]);

    // Two filters that leave nothing between them.
    await pick(page, select(page, "Team"), "South");
    await page.getByRole("heading", { name: "No tickets match these filters" }).waitFor();
    await press(page, page.getByRole("button", { name: "Clear filters" }));
    await until(() => subjects(page), [high]);
    assert.equal(await page.getByRole("button", { name: "Mine and unassigned" }).getAttribute("aria-pressed"), "true");

    for (const [view, wanted] of [["Resolved", [resolved]], ["Closed", [closed]], ["All open", [urgent, high, normal, low]]]) {
      await press(page, page.getByRole("button", { name: view, exact: true }));
      await until(() => subjects(page), wanted);
      assert.equal(await page.getByRole("button", { name: view, exact: true }).getAttribute("aria-pressed"), "true");
    }
    await pick(page, select(page, "Status"), "Pending");
    await page.getByRole("heading", { name: "No tickets match these filters" }).waitFor();
  });

  for (const width of widths) {
    await t.test(`AC-SUP-009 AC-SUP-012 a link to a colleague's or a team's queue at ${width} px says that the names load, then whose it is`, async (t) => {
      const MEMBERS = "**/api/v1/workspaces/*/memberships*";
      const TEAMS = "**/api/v1/workspaces/*/teams*";
      const page = await open(t, Olive, width);
      const shown = (name, text) => page.getByRole(name === "Team" ? "combobox" : "button", { name, exact: true }).filter({ hasText: text });
      const releases = [await hold(page, MEMBERS), await hold(page, TEAMS)];
      await page.goto(at(`/tickets?view=open&assignee=${members.Rae}&team=${teams.south}`));
      for (const name of ["Assignee", "Team"]) await shown(name, "Loading…").waitFor();
      assert.equal(await page.getByText(/^Another (member|team)$/).count(), 0, "nobody is called a stranger before the names are known");
      await fits(page);
      await snap(page, `queue-names-loading-${width}`);
      for (const release of releases) release();
      await shown("Assignee", /^Rae/).waitFor();
      await shown("Team", "South").waitFor();
      for (const address of [MEMBERS, TEAMS]) await page.unroute(address);

      // Someone the list does not have, such as in an old link.
      const nobody = "00000000-0000-4000-8000-000000000000";
      await page.goto(at(`/tickets?view=open&assignee=${nobody}&team=${nobody}`));
      await shown("Assignee", "Another member").waitFor();
      await shown("Team", "Another team").waitFor();
      await fits(page);
      await snap(page, `queue-names-unknown-${width}`);
      await page.goto(at(`/tickets?view=open&assignee=${members.Olive}`));
      await shown("Assignee", /^Me$/).waitFor();
    });
  }

  await t.test("AC-SUP-009 AC-SUP-012 a Rep's queue on a phone, and a refresh that fails keeps what is shown", async (t) => {
    const page = await open(t, Rae, 390);
    await page.clock.install();
    await page.goto(at("/tickets"));
    await until(() => subjects(page), [urgent, high, normal]);
    await fits(page);
    await snap(page, "queue-390");
    await pick(page, select(page, "View"), "My teams");
    await until(() => subjects(page), [urgent, high]);
    await pick(page, select(page, "View"), "All open");
    await until(() => subjects(page), [urgent, high, normal, low]);
    await page.getByText("Showing 4 of 4").waitFor();

    const mend = await fail(page, LIST, "req-refresh");
    // The time left is asked for again every minute.
    await page.clock.fastForward(61_000);
    await page.getByText("Could not refresh. Showing what was loaded earlier.").waitFor();
    assert.deepEqual(await subjects(page), [urgent, high, normal, low]);
    await fits(page);
    await mend();
    await press(page, page.getByRole("button", { name: "Try again" }));
    await page.getByText("Could not refresh.").waitFor({ state: "detached" });
  });

  for (const width of widths) {
    await t.test(`AC-SUP-012 a ticket at ${width} px loads, fails, recovers and is not found`, async (t) => {
      const page = await open(t, Rae, width);
      const release = await hold(page, ONE);
      await page.goto(at(`/tickets/${made.urgent.id}`));
      await page.getByRole("status").filter({ hasText: "Loading ticket" }).waitFor();
      await fits(page);
      release();
      await page.getByRole("heading", { name: urgent, level: 1 }).waitFor();
      await page.getByRole("progressbar", { name: "First reply" }).waitFor();
      await page.getByRole("heading", { name: "History" }).waitFor();
      await fits(page);
      await snap(page, `detail-${width}`);
      await page.unroute(ONE);

      const mend = await fail(page, ONE, "req-ticket");
      await page.reload();
      await page.getByRole("main").getByRole("alert").filter({ hasText: "req-ticket" }).waitFor();
      await fits(page);
      await mend();
      await press(page, page.getByRole("button", { name: "Try again" }));
      await page.getByRole("heading", { name: urgent, level: 1 }).waitFor();

      for (const id of [randomUUID(), "nonsense"]) {
        await page.goto(at(`/tickets/${id}`));
        await page.getByRole("heading", { name: "Ticket not found" }).waitFor();
      }
      await fits(page);
    });
  }

  await t.test("AC-SUP-001 AC-SUP-012 a Rep creates a ticket on a phone by keyboard, told what is missing", async (t) => {
    const page = await open(t, Rae, 390);
    await page.goto(at("/tickets"));
    await until(() => subjects(page), [urgent, high, normal]);
    const button = page.getByRole("button", { name: "New ticket" });
    await press(page, button);
    const dialog = page.getByRole("dialog", { name: "New ticket" });
    assert.ok(await focusWithin(dialog));
    const subject = dialog.getByLabel("Subject");
    await press(page, subject);
    await dialog.getByText("Choose the contact who asked.").waitFor();
    assert.ok(await hasFocus(subject), "the first field to correct has the focus");
    assert.equal(await subject.getAttribute("aria-invalid"), "true");
    await fits(page);
    await snap(page, "create-390");
    await page.keyboard.type("Delivery came without the cable");
    await search(page, dialog, "Requester", /^Rita/);
    assert.match(await chosen(dialog, "Requester"), /^Rita/);
    await pick(page, select(dialog, "Priority"), "Urgent");
    await press(page, dialog.getByRole("button", { name: "Create ticket" }));
    await toast(page, "created.");
    await dialog.waitFor({ state: "detached" });
    assert.ok(await hasFocus(button), "the focus is back where the form was opened");
    await until(() => subjects(page), [urgent, "Delivery came without the cable", high, normal]);
    const [saved] = (await stack.admin.query("select priority, status, assignee_membership_id as assignee, requester_contact_id as requester from tickets where subject = 'Delivery came without the cable'")).rows;
    assert.deepEqual([saved.priority, saved.assignee, saved.requester], ["URGENT", members.Rae, rita]);
  });

  await t.test("AC-SUP-003 AC-SUP-012 a Rep works a ticket to its end by keyboard", async (t) => {
    const page = await open(t, Rae);
    await page.goto(at("/tickets"));
    const link = queue(page).getByRole("link", { name: high });
    await link.waitFor();
    await tabTo(page, link);
    await page.keyboard.press("Enter");
    await page.getByRole("heading", { name: high, level: 1 }).waitFor();
    await page.getByText("Nobody has taken this ticket yet.").waitFor();
    const history = page.getByRole("region", { name: "History" });

    await pick(page, select(page, "Assignee"), "Rae (me)");
    await toast(page, "Assigned to Rae.");
    await page.getByText("Nobody has taken this ticket yet.").waitFor({ state: "detached" });
    await until(async () => (await row(made.high.id)).status, "OPEN");
    await pick(page, select(page, "Priority"), "Normal");
    await toast(page, "Priority set to normal.");
    await history.getByText("Priority changed from High to Normal").waitFor();

    await press(page, page.getByRole("button", { name: "Edit subject" }));
    const dialog = page.getByRole("dialog", { name: "Edit subject" });
    assert.ok(await focusWithin(dialog));
    await dialog.getByLabel("Subject").focus();
    await page.keyboard.press("Control+A");
    await page.keyboard.type("Invoice 12 has the wrong address");
    await page.keyboard.press("Enter");
    await page.getByRole("heading", { name: "Invoice 12 has the wrong address", level: 1 }).waitFor();
    await dialog.waitFor({ state: "detached" });
    assert.ok(await hasFocus(page.getByRole("button", { name: "Edit subject" })));

    await press(page, page.getByRole("button", { name: "Wait for customer" }));
    await toast(page, "is now pending.");
    // The solution's clock waits with the customer; the first reply is still owed.
    await until(async () => /^Paused/.test((await page.getByRole("progressbar", { name: "Solution" }).getAttribute("aria-valuetext")) ?? ""), true);

    // Someone else changes it while it is on the screen.
    ok(await change(Mina, made.high.id, { priority: "LOW" }));
    await press(page, page.getByRole("button", { name: "Resolve", exact: true }));
    await page.getByText("Someone else changed this ticket. The latest version is shown; try again.").waitFor();
    assert.equal((await row(made.high.id)).status, "PENDING");
    await history.getByText("Priority changed from Normal to Low").waitFor();
    await press(page, page.getByRole("button", { name: "Resolve", exact: true }));
    await toast(page, "is now resolved.");
    await page.getByText("It opens again if the customer replies, and closes on").waitFor();
    await press(page, page.getByRole("button", { name: "Close ticket" }));
    await toast(page, "is now closed.");
    await page.getByText("This ticket no longer changes.").waitFor();
    for (const name of ["Set to open", "Resolve", "Wait for customer", "Edit subject"]) assert.equal(await page.getByRole("button", { name, exact: true }).count(), 0, name);
    assert.equal(await select(page, "Assignee").count(), 0);
    await snap(page, "detail-closed");
    assert.equal((await row(made.high.id)).status, "CLOSED");
  });

  await t.test("AC-SUP-009 the next tickets come after the first 25, none twice", async (t) => {
    for (let n = 1; n <= 26; n += 1) await create(Olive, { subject: `Question ${n}`, requesterContactId: rita, priority: "LOW", assigneeMembershipId: members.Mina });
    const page = await open(t, Mina);
    await page.goto(at("/tickets?sort=oldest&status=OPEN&assignee=me"));
    await page.getByText("Showing 25 of 26").waitFor();
    await press(page, page.getByRole("button", { name: "Show more" }));
    await page.getByText("Showing 26 of 26").waitFor();
    assert.deepEqual(await subjects(page), Array.from({ length: 26 }, (_none, index) => `Question ${index + 1}`));
    assert.equal(await page.getByRole("button", { name: "Show more" }).count(), 0);
  });

  assert.deepEqual(errors, [], "no script error on any page");
});
