import assert from "node:assert/strict";
import { test } from "node:test";
import { isScopedPermission } from "@folio/contracts/tenancy";
import { ticketPages } from "./ticket-pages.mjs";
import { mailOf, startTickets, T } from "./ticket-stack.mjs";
import { focusWithin, hasFocus } from "./ui-ready.mjs";

const LIST = "**/api/v1/workspaces/*/tickets?*";
const TICKETS = /\/api\/v1\/workspaces\/[^/]+\/tickets$/;
const FROM_CONVERSATION = "**/api/v1/workspaces/*/conversations/*/ticket";
const CONVERSATION = /\/api\/v1\/workspaces\/[^/]+\/conversations\/[^/?]+$/;
const INBOX_TICKETS = "**/api/v1/workspaces/*/inboxes/*/tickets";
const ONE = /\/api\/v1\/workspaces\/[^/]+\/tickets\/[^/?]+$/;
const TARGETS = "**/api/v1/workspaces/*/support/settings/targets";
const REPORT = "**/api/v1/workspaces/*/reports/support?*";
const OPTIONS = "**/api/v1/workspaces/*/option-sets/*/options";
const widths = [1440, 390];
const unbroken = "Anlagenbetriebsstundenaufzeichnungsgeraet".repeat(4);
const minutes = (from, count) => new Date(Date.parse(from) + count * 60_000).toISOString();

// Support where it meets the other screens: the panel and the setting of an inbox, the conversation in a ticket, the
// category pick list and the report, with what each says while it loads, fails, is refused or is not for the member.
test("TC-SUP-004 AC-SUP-012 tickets in the inbox, the settings and the reports in Chromium", async (t) => {
  const stack = await startTickets(t, "folio_ticket_parts_test");
  const { admin, people, members, ws, teams, contact, ask, ok, create, one } = stack;
  const { Olive, Rae, Otto, Sol } = people;
  const mail = mailOf(stack);
  const help = await mail.connect("help");
  const helpInbox = await mail.inbox("Help desk", help, ["Rae", "Mina"]);
  const rita = await contact("Rita Lindqvist", members.Rae);
  /** A conversation the customer started in the support inbox, with as many later emails. */
  const conversation = async (subject, { from = "rita.lindqvist@client.test", more = 0 } = {}) => {
    const first = mail.letter(help, from, { subject, text: `${subject}. Can you help us?` });
    await mail.receive(help, first);
    for (let n = 1; n <= more; n += 1) await mail.receive(help, mail.letter(help, from, { subject: `Re: ${subject}`, inReplyTo: first.rfcMessageId, text: `More about it, part ${n}.` }));
    return mail.conversationOf(first);
  };
  const talks = {
    1440: await conversation("The order arrived damaged", { more: 6 }),
    390: await conversation(`The label says ${unbroken}`),
    stranger: await conversation("Who can help me?", { from: "nobody@stranger.test" }),
    taken: await conversation("The app stays white"),
  };
  const { errors, open, at, snap, fits, hold, fail, until, tabTo, press, type, pick, search, select, toast, queue, subjects } = await ticketPages(stack);
  /** Opens a menu and chooses in it by keyboard alone. */
  const choose = async (page, button, item) => {
    await press(page, button);
    const wanted = page.getByRole("menuitem", { name: item, exact: true });
    await wanted.waitFor();
    await until(async () => {
      if (await wanted.evaluate((node) => node === document.activeElement)) return true;
      await page.keyboard.press("ArrowDown");
      return false;
    }, true);
    await page.keyboard.press("Enter");
  };

  for (const width of widths) {
    await t.test(`AC-SUP-002 AC-SUP-012 a ticket from the inbox at ${width} px: loading, failing, refused and made, by keyboard`, async (t) => {
      const page = await open(t, Rae, width);
      const release = await hold(page, LIST);
      await page.goto(at(`/inbox?conversation=${talks[width]}`));
      const panel = page.getByRole("region", { name: "Ticket", exact: true });
      await panel.getByRole("status").filter({ hasText: "Loading ticket" }).waitFor();
      assert.equal(await panel.getByRole("button", { name: "Create ticket" }).count(), 0, "nothing is offered before the answer");
      await fits(page);
      release();
      await panel.getByText("Track this conversation as a customer problem until it is solved.").waitFor();
      await page.unroute(LIST);

      const mend = await fail(page, LIST, "req-panel");
      await page.reload();
      await panel.getByRole("alert").filter({ hasText: "req-panel" }).waitFor();
      await fits(page);
      await snap(page, `panel-error-${width}`);
      await mend();
      await press(page, panel.getByRole("button", { name: "Try again" }));
      const button = panel.getByRole("button", { name: "Create ticket" });
      await button.waitFor();
      await snap(page, `panel-none-${width}`);

      await press(page, button);
      const dialog = page.getByRole("dialog", { name: "Create ticket" });
      assert.ok(await focusWithin(dialog));
      const subject = dialog.getByLabel("Subject");
      assert.equal(await subject.inputValue(), width === 1440 ? "The order arrived damaged" : `The label says ${unbroken}`.slice(0, 200));
      assert.equal(await dialog.getByRole("button", { name: "Requester" }).count(), 0, "the conversation's contact asks");
      await select(dialog, "Category").waitFor();
      await fits(page);
      await snap(page, `panel-create-${width}`, {});
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "detached" });
      assert.ok(await hasFocus(button), "the focus is back where the form was opened");

      await press(page, button);
      const back = await fail(page, FROM_CONVERSATION, "req-create", "POST");
      await pick(page, select(dialog, "Priority"), "High");
      await pick(page, select(dialog, "Team"), "North");
      const send = dialog.getByRole("button", { name: "Create ticket" });
      await press(page, send);
      await dialog.getByRole("alert").filter({ hasText: "req-create" }).waitFor();
      assert.equal(await select(dialog, "Team").textContent(), "North", "what was chosen stays");
      assert.ok(await hasFocus(send), "the keyboard is still at the button to press again");
      await fits(page);
      await snap(page, `panel-create-error-${width}`, {});
      await back();
      await page.keyboard.press("Enter");
      await toast(page, "is linked to this conversation.");
      await dialog.waitFor({ state: "detached" });
      const link = panel.getByRole("link", { name: /^T-/ });
      await link.waitFor();
      assert.ok(await hasFocus(link), "the focus is at the ticket that took the button's place");
      await panel.getByText("High", { exact: true }).waitFor();
      await panel.getByText(/Rae$/).waitFor();
      await fits(page);
      await snap(page, `panel-ticket-${width}`);
      const [saved] = await mail.ticketsOf(talks[width]);
      assert.deepEqual([saved.priority, saved.team_id, saved.assignee_membership_id, saved.requester_contact_id], ["HIGH", teams.north, members.Rae, rita]);
    });
  }

  await t.test("AC-SUP-001 a conversation with nobody known asks who the requester is", async (t) => {
    const page = await open(t, Rae, 390);
    await page.goto(at(`/inbox?conversation=${talks.stranger}`));
    const button = page.getByRole("button", { name: "Create ticket" });
    await press(page, button);
    const dialog = page.getByRole("dialog", { name: "Create ticket" });
    assert.ok(await focusWithin(dialog));
    await press(page, dialog.getByRole("button", { name: "Create ticket" }));
    await dialog.getByText("Choose the contact who asked.").waitFor();
    assert.ok(await hasFocus(dialog.getByRole("button", { name: "Requester", exact: true })), "the field to correct has the focus");
    await snap(page, "panel-stranger-390", {});
    await search(page, dialog, "Requester", /^Rita/);
    await press(page, dialog.getByRole("button", { name: "Create ticket" }));
    await toast(page, "is linked to this conversation.");
    assert.equal((await mail.ticketsOf(talks.stranger))[0].requester_contact_id, rita);
  });

  await t.test("AC-SUP-002 AC-SUP-008 a conversation whose ticket the member cannot see says so", async (t) => {
    // Otto reads the inbox, but sees neither Rita nor the ticket.
    const inbox = (await ask(Olive, "GET", "/api/v1/workspaces/{workspaceId}/inboxes")).body.data.find(({ id }) => id === helpInbox);
    ok(await ask(Olive, "PUT", "/api/v1/workspaces/{workspaceId}/inboxes/{inboxId}/members", { values: { inboxId: helpInbox }, body: { expectedVersion: inbox.version, membershipIds: [members.Rae, members.Mina, members.Otto] } }));
    ok(await ask(Rae, "POST", T.fromConversation, { values: { conversationId: talks.taken }, body: {} }), 201);
    const page = await open(t, Otto);
    await page.goto(at(`/inbox?conversation=${talks.taken}`));
    await press(page, page.getByRole("button", { name: "Create ticket" }));
    const dialog = page.getByRole("dialog", { name: "Create ticket" });
    assert.ok(await focusWithin(dialog));
    await press(page, dialog.getByRole("button", { name: "Create ticket" }));
    await dialog.getByText("This conversation already has a ticket that you can't see. Ask an owner or admin.").waitFor();
    await snap(page, "panel-refused-1440", {});
  });

  for (const width of widths) {
    await t.test(`AC-SUP-003 AC-SUP-012 the conversation in a ticket at ${width} px: loading, failing and shown`, async (t) => {
      const [ticket] = await mail.ticketsOf(talks[width]);
      const page = await open(t, Rae, width);
      const release = await hold(page, CONVERSATION);
      await page.goto(at(`/tickets/${ticket.id}`));
      const part = page.getByRole("region", { name: "Conversation", exact: true });
      await part.getByRole("status").filter({ hasText: "Loading conversation" }).waitFor();
      await page.getByRole("heading", { name: "History" }).waitFor();
      await fits(page);
      await snap(page, `conversation-loading-${width}`);
      release();
      const messages = part.getByRole("list", { name: "Latest messages and notes" }).getByRole("article");
      await messages.first().waitFor();
      assert.equal(await messages.count(), width === 1440 ? 5 : 1);
      assert.equal(await part.getByRole("link", { name: "See earlier messages" }).count(), width === 1440 ? 1 : 0);
      await fits(page);
      await snap(page, `conversation-${width}`);
      await page.unroute(CONVERSATION);

      const mend = await fail(page, CONVERSATION, "req-talk");
      await page.reload();
      await part.getByRole("alert").filter({ hasText: "req-talk" }).waitFor();
      await page.getByRole("heading", { name: "History" }).waitFor();
      await fits(page);
      await mend();
      await press(page, part.getByRole("button", { name: "Try again" }));
      await messages.first().waitFor();
      await press(page, page.getByRole("link", { name: "Reply in conversation" }));
      await page.waitForURL(`**/inbox?conversation=${talks[width]}`);
      await page.getByRole("region", { name: "Ticket", exact: true }).getByRole("link", { name: /^T-/ }).waitFor();
    });
  }

  await t.test("AC-SUP-012 the keyboard keeps its place when a ticket is changed, and when a change fails", async (t) => {
    const { id } = await create(Olive, { subject: "Keys stay where they are", requesterContactId: rita, assigneeMembershipId: members.Rae });
    const page = await open(t, Rae);
    await page.goto(at(`/tickets/${id}`));
    await page.getByRole("heading", { name: "Keys stay where they are", level: 1 }).waitFor();
    for (const [label, option, said] of [["Priority", "High", "Priority set to high."], ["Team", "North", "Given to North."], ["Category", "General", "Category saved."], ["Assignee", "Mina", "Assigned to Mina."]]) {
      await pick(page, select(page, label), option);
      await toast(page, said);
      assert.ok(await hasFocus(select(page, label)), `${label} still has the focus`);
    }
    const mend = await fail(page, ONE, "req-move", "PATCH");
    const resolve = page.getByRole("button", { name: "Resolve", exact: true });
    await press(page, resolve);
    await page.getByRole("main").getByRole("alert").filter({ hasText: "req-move" }).waitFor();
    assert.ok(await hasFocus(resolve), "the button can be pressed again");
    await snap(page, "detail-failed-1440");
    await pick(page, select(page, "Priority"), "Low");
    await until(async () => (await page.getByRole("button", { name: "Resolve", exact: true }).isEnabled()), true);
    assert.equal(await select(page, "Priority").textContent(), "High", "a change that failed is not shown");
    assert.ok(await hasFocus(select(page, "Priority")));
    await mend();
    const wait = page.getByRole("button", { name: "Wait for customer" });
    await press(page, wait);
    await toast(page, "is now pending.");
    await wait.waitFor({ state: "detached" });
    assert.ok(await focusWithin(page.getByRole("main")), "the focus stays on the page when its button is gone");
    await press(page, page.getByRole("button", { name: "Resolve", exact: true }));
    await toast(page, "is now resolved.");
    await page.getByRole("button", { name: "Close ticket" }).waitFor();
    assert.ok(await focusWithin(page.getByRole("main")));
    await snap(page, "detail-resolved-1440");

    // A subject of nothing, sent with the button.
    await press(page, page.getByRole("button", { name: "Edit subject" }));
    const dialog = page.getByRole("dialog", { name: "Edit subject" });
    assert.ok(await focusWithin(dialog));
    const subject = dialog.getByLabel("Subject");
    await type(page, subject, " ");
    await press(page, dialog.getByRole("button", { name: "Save subject" }));
    await until(() => subject.getAttribute("aria-invalid"), "true");
    assert.ok(await hasFocus(subject), "the field to correct has the focus");
    await snap(page, "subject-error-1440", {});
  });

  for (const width of widths) {
    await t.test(`AC-SUP-012 an inbox's ticket setting at ${width} px: loading, failing, refused and saved, by keyboard`, async (t) => {
      const page = await open(t, Olive, width);
      const release = await hold(page, INBOX_TICKETS);
      await page.goto(at("/settings/inboxes"));
      const actions = page.getByRole("button", { name: "Actions for Help desk" });
      await choose(page, actions, "Tickets…");
      const dialog = page.getByRole("dialog", { name: "Tickets from Help desk" });
      await dialog.getByRole("status").filter({ hasText: "Loading ticket settings" }).waitFor();
      assert.ok(await focusWithin(dialog));
      await fits(page);
      await snap(page, `inbox-setting-loading-${width}`, {});
      release();
      const box = dialog.getByRole("checkbox", { name: "Create a ticket for each new conversation" });
      await box.waitFor();
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "detached" });
      assert.ok(await hasFocus(actions), "the focus is back at the menu");
      await page.unroute(INBOX_TICKETS);

      const mend = await fail(page, INBOX_TICKETS, "req-setting");
      await choose(page, actions, "Tickets…");
      await dialog.getByRole("alert").filter({ hasText: "req-setting" }).waitFor();
      await fits(page);
      await mend();
      await press(page, dialog.getByRole("button", { name: "Try again" }));
      await box.waitFor();
      const before = (await box.getAttribute("aria-checked")) === "true";
      assert.equal(before, width === 390, "what the wider screen saved is there");
      await press(page, box, "Space");
      await until(() => box.getAttribute("aria-checked"), String(!before));
      await pick(page, select(dialog, "Priority"), width === 1440 ? "High" : "Urgent");
      await pick(page, select(dialog, "Team"), "North");

      const back = await fail(page, INBOX_TICKETS, "req-save", "PUT");
      const save = dialog.getByRole("button", { name: "Save", exact: true });
      await press(page, save);
      await dialog.getByRole("alert").filter({ hasText: "req-save" }).waitFor();
      assert.ok(await hasFocus(save));
      await fits(page);
      await snap(page, `inbox-setting-error-${width}`, {});
      await back();
      await page.keyboard.press("Enter");
      await toast(page, before ? "Help desk no longer creates tickets." : "New conversations in Help desk become tickets.");
      await dialog.waitFor({ state: "detached" });
      assert.ok(await hasFocus(actions));
      const stored = await one("select enabled, default_priority, team_id from ticket_inboxes where inbox_id = $1", [helpInbox]);
      assert.deepEqual(stored, { enabled: !before, default_priority: width === 1440 ? "HIGH" : "URGENT", team_id: teams.north });

      // Someone else saves while the form is open.
      await choose(page, actions, "Tickets…");
      await box.waitFor();
      await press(page, box, "Space");
      const now = ok(await ask(Olive, "GET", T.inboxTickets, { values: { inboxId: helpInbox } }));
      ok(await ask(Olive, "PUT", T.inboxTickets, { values: { inboxId: helpInbox }, body: { expectedVersion: now.version, enabled: !before, defaultPriority: "LOW", teamId: null } }));
      await press(page, save);
      await dialog.getByText("Someone else changed these settings, so nothing was saved. Close this window and open it again to see them.").waitFor();
      await fits(page);
      await snap(page, `inbox-setting-refused-${width}`, {});
      // Closing asks about what was not saved.
      await page.keyboard.press("Escape");
      const asked = page.getByRole("alertdialog", { name: "Discard your changes?" });
      assert.ok(await hasFocus(asked.getByRole("button", { name: "Keep editing" })));
      await press(page, asked.getByRole("button", { name: "Discard changes" }));
      await dialog.waitFor({ state: "detached" });
      await choose(page, actions, "Tickets…");
      await until(() => select(dialog, "Priority").textContent(), "Low");
    });
  }

  for (const width of widths) {
    await t.test(`AC-SUP-012 a new ticket category at ${width} px, offered in a ticket at once, by keyboard`, async (t) => {
      const page = await open(t, Olive, width);
      await page.goto(at("/settings/customization"));
      const list = page.getByRole("region", { name: "Ticket categories" });
      const label = list.getByLabel("New category");
      const add = list.getByRole("button", { name: "Add category" });
      await label.waitFor();
      await list.getByRole("listitem").filter({ hasText: "General" }).waitFor();
      await press(page, add);
      await until(() => label.getAttribute("aria-invalid"), "true");
      assert.ok(await hasFocus(label), "the field to correct has the focus");
      await fits(page);
      await list.scrollIntoViewIfNeeded();
      await snap(page, `categories-error-${width}`, {});
      const name = width === 1440 ? "Delivery" : "Billing and refunds";
      await type(page, label, "General");
      await press(page, label);
      // Its key GENERAL is the first thing the server refuses, so that is the field to correct; then the name itself.
      const key = list.getByLabel("Key");
      await list.getByText("Use a key this list has never had.").waitFor();
      assert.ok(await hasFocus(key), "the key that is taken has the focus");
      await type(page, key, "GENERAL_TWO");
      await page.keyboard.press("Enter");
      await list.getByText("Use a label no other active option has.").waitFor();
      assert.ok(await hasFocus(label), "the name that is taken has the focus");
      await page.reload();
      const back = await fail(page, OPTIONS, "req-category", "POST");
      await type(page, label, name);
      await page.keyboard.press("Enter");
      await list.getByRole("alert").filter({ hasText: "req-category" }).waitFor();
      assert.equal(await label.inputValue(), name);
      assert.ok(await hasFocus(label));
      await fits(page);
      await back();
      await page.keyboard.press("Enter");
      await toast(page, `“${name}” added to ticket categories.`);
      assert.ok(await hasFocus(label), "the next one can be typed at once");
      await fits(page);
      await list.scrollIntoViewIfNeeded();
      await snap(page, `categories-${width}`, {});

      await page.goto(at("/tickets"));
      await press(page, page.getByRole("button", { name: "New ticket", exact: true }).first());
      const dialog = page.getByRole("dialog", { name: "New ticket" });
      assert.ok(await focusWithin(dialog));
      await fits(page);
      await snap(page, `create-empty-${width}`, {});
      await type(page, dialog.getByLabel("Subject"), `About ${name.toLowerCase()}`);
      await search(page, dialog, "Requester", /^Rita/);
      await pick(page, select(dialog, "Category"), name);
      // A contact that is archived between choosing it and sending the form.
      await admin.query("update contacts set archived_at = now() where id = $1", [rita]);
      await press(page, dialog.getByRole("button", { name: "Create ticket" }));
      await dialog.getByRole("alert").waitFor();
      assert.ok(await hasFocus(dialog.getByRole("button", { name: "Requester", exact: true })), "the field the server refused has the focus");
      await fits(page);
      await snap(page, `create-refused-${width}`, {});
      await admin.query("update contacts set archived_at = null where id = $1", [rita]);
      const failing = await fail(page, TICKETS, "req-new", "POST");
      const send = dialog.getByRole("button", { name: "Create ticket" });
      await press(page, send);
      await dialog.getByRole("alert").filter({ hasText: "req-new" }).waitFor();
      assert.ok(await hasFocus(send));
      await failing();
      await page.keyboard.press("Enter");
      await toast(page, "created.");
      await until(async () => (await one("select count(*)::int as n from tickets where subject = $1", [`About ${name.toLowerCase()}`])).n, 1);
      const [{ category, id }] = (await admin.query("select id, category from tickets where subject = $1", [`About ${name.toLowerCase()}`])).rows;
      assert.equal(category, width === 1440 ? "DELIVERY" : "BILLING_AND_REFUNDS");
      await page.goto(at(`/tickets/${id}`));
      await until(async () => (await select(page, "Category").textContent()), name);
    });
  }

  await t.test("AC-SUP-012 targets and hours saved on a phone, refused and overtaken, by keyboard", async (t) => {
    const page = await open(t, Olive, 390);
    await page.goto(at("/settings/support"));
    const targets = page.getByRole("form", { name: "Response targets" });
    const hours = page.getByRole("form", { name: "Business hours" });
    const days = hours.getByRole("group", { name: "Open days and hours, at least one day" });
    await days.waitFor();
    assert.equal(await days.getByRole("checkbox").count(), 7, "the seven days are one required group");
    const urgent = page.getByLabel("Urgent: First reply");
    await type(page, urgent, "1 h");
    await type(page, page.getByLabel("Urgent: Solve within"), "1001 h");
    await page.keyboard.press("Enter");
    await targets.getByText("Use up to 1000 hours.").waitFor();
    assert.ok(await hasFocus(page.getByLabel("Urgent: Solve within")));
    await fits(page);
    await type(page, page.getByLabel("Urgent: Solve within"), "8 h");
    const back = await fail(page, TARGETS, "req-targets", "PUT");
    const save = targets.getByRole("button", { name: "Save changes" });
    await press(page, save);
    await targets.getByRole("alert").filter({ hasText: "req-targets" }).waitFor();
    assert.equal(await urgent.inputValue(), "1 h");
    assert.ok(await hasFocus(save));
    await fits(page);
    await snap(page, "settings-failed-390");
    await back();
    await page.keyboard.press("Enter");
    await toast(page, "Targets saved.");
    await page.getByText("Targets don't count yet.").waitFor();
    // Nothing is left to save, so the button is off; the keyboard goes on from there and not from the top of the page.
    await page.keyboard.press("Tab");
    assert.ok(await focusWithin(hours));

    await press(page, hours.getByRole("button", { name: "Add day" }));
    await hours.getByText("Enter a date as YYYY-MM-DD.").waitFor();
    assert.ok(await hasFocus(hours.getByLabel("Date", { exact: true })));
    for (const day of ["Monday", "Wednesday"]) await press(page, hours.getByRole("checkbox", { name: day }), "Space");
    await press(page, hours.getByRole("button", { name: "Save changes" }));
    await hours.getByText("Enter a time, such as 9:00 AM.").first().waitFor();
    assert.ok(await hasFocus(page.getByLabel("Monday opens at")));
    await fits(page);
    await snap(page, "hours-error-390");
    for (const day of ["Monday", "Wednesday"]) {
      await type(page, page.getByLabel(`${day} opens at`), "9:00 AM");
      await type(page, page.getByLabel(`${day} closes at`), "5:00 PM");
    }
    for (const day of ["2099-12-25", "2099-01-01"]) {
      await type(page, hours.getByLabel("Date", { exact: true }), day);
      await page.keyboard.press("Enter");
    }
    const closed = hours.getByRole("list", { name: "Closed days" }).getByRole("listitem");
    await until(() => closed.count(), 2);
    await press(page, closed.first().getByRole("button"));
    await until(() => closed.count(), 1);
    assert.ok(await hasFocus(hours.getByLabel("Date", { exact: true })));
    await press(page, hours.getByRole("button", { name: "Save changes" }));
    await toast(page, "Business hours saved.");
    await fits(page);
    await snap(page, "hours-saved-390");

    // Another administrator saves while this one types; nothing of theirs is lost unseen.
    await type(page, urgent, "2 h");
    const now = ok(await ask(Olive, "GET", T.settings));
    ok(await ask(people.Ada, "PUT", T.targets, { body: { expectedVersion: now.policy.version, targets: now.policy.targets.map((one) => (one.priority === "URGENT" ? { ...one, firstResponseMinutes: 30 } : one)) } }));
    await page.keyboard.press("Enter");
    await targets.getByText("Someone else saved these settings while you were editing.").waitFor();
    assert.ok(await save.isDisabled());
    await fits(page);
    await snap(page, "settings-overtaken-390");
    await press(page, targets.getByRole("button", { name: "Load the latest settings" }));
    await until(() => urgent.inputValue(), "30 min");
    await page.keyboard.press("Tab");
    assert.ok(await focusWithin(targets), "the keyboard goes on in the form");
  });

  await t.test("AC-SUP-009 AC-SUP-012 a long queue entry fits every width, with its time left", async (t) => {
    await contact(unbroken.slice(0, 90), members.Rae);
    const named = (await one("select id from contacts where last_name = $1", [unbroken.slice(0, 90)])).id;
    const long = await create(Olive, { subject: unbroken.slice(0, 160), requesterContactId: named, priority: "URGENT", assigneeMembershipId: members.Rae, teamId: teams.north });
    await admin.query(`update tickets set first_response_target_minutes = 60, first_response_used_seconds = 3600, first_response_running_since = null, first_response_due_at = null, first_response_breached_at = now() - interval '1 hour', first_responded_at = now(),
      resolution_target_minutes = 480, resolution_used_seconds = 23400, resolution_running_since = now(), resolution_due_at = now() + interval '90 minutes' where id = $1`, [long.id]);
    for (const width of [1440, 1024, 768, 390, 320]) {
      const page = await open(t, Rae, width);
      await page.goto(at("/tickets?view=open"));
      await until(async () => (await subjects(page)).includes(long.subject), true);
      await fits(page);
      if (width >= 1024) {
        const cell = queue(page).getByRole("cell", { name: "Unassigned" }).first();
        assert.ok(await cell.evaluate((node) => {
          const text = document.createRange();
          text.selectNodeContents(node);
          return text.getClientRects().length === 1;
        }), "a word is not broken in two");
      }
      await snap(page, `queue-long-${width}`);
      await page.goto(at(`/tickets/${long.id}`));
      await page.getByRole("heading", { level: 1, name: long.subject }).waitFor();
      await page.getByRole("progressbar", { name: "First reply" }).waitFor();
      await page.getByText("Ticket created").waitFor();
      await fits(page);
      await snap(page, `detail-long-${width}`);
    }
  });

  // March 2026, worked out by hand: replies after 10, 30 and 50 minutes, solutions after 100, 200 and 300. Reports say
  // hours with one decimal: 100 minutes are 1.7 hours, 200 are 3.3.
  const march = "2026-03-10T10:00:00.000Z";
  let number = 900;
  const store = async (fields) => {
    number += 1;
    const values = { workspace_id: ws.id, number, subject: `March ${number}`, requester_contact_id: rita, status: "OPEN", created_at: march, ...fields };
    const names = Object.keys(values);
    await admin.query(`insert into tickets (${names.join(", ")}) values (${names.map((_name, index) => `$${index + 1}`).join(", ")})`, Object.values(values));
  };
  const solved = (after) => ({ status: "RESOLVED", resolved_at: minutes(march, after) });
  const answered = (after) => ({ first_responded_at: minutes(march, after) });
  await store({ priority: "HIGH", assignee_membership_id: members.Rae, ...answered(10), ...solved(100), first_response_target_minutes: 60, resolution_target_minutes: 240 });
  await store({ priority: "HIGH", assignee_membership_id: members.Rae, ...answered(30), first_response_target_minutes: 20, first_response_breached_at: minutes(march, 20), resolution_target_minutes: 240, resolution_running_since: march, resolution_due_at: "2999-01-01T00:00:00Z" });
  await store({ ...answered(50), ...solved(300) });
  // Solved without an answer, so it owes none.
  await store({ priority: "LOW", assignee_membership_id: members.Otto, ...solved(200), first_response_target_minutes: 60, resolution_target_minutes: 120, resolution_breached_at: minutes(march, 120) });
  const MARCH = "view=support&period=custom&from=2026-03-01&to=2026-03-31";

  for (const width of widths) {
    await t.test(`AC-SUP-010 AC-SUP-012 the Support report at ${width} px: loading, empty, failing and with its figures, by keyboard`, async (t) => {
      const page = await open(t, Olive, width);
      const release = await hold(page, REPORT);
      await page.goto(at("/reports"));
      const first = page.getByRole("tab", { name: "Funnel" });
      await first.waitFor();
      await first.focus();
      assert.ok(await hasFocus(first));
      // The tabs go round: the last one is before the first.
      await page.keyboard.press("ArrowLeft");
      const tab = page.getByRole("tab", { name: "Support" });
      assert.ok(await hasFocus(tab));
      await until(() => tab.getAttribute("aria-selected"), "true");
      await page.getByRole("status").filter({ hasText: "Loading the report" }).waitFor();
      for (const part of ["By priority", "By assignee"]) await page.getByRole("tabpanel").getByText(part, { exact: true }).waitFor();
      await fits(page);
      await snap(page, `report-loading-${width}`);
      release();
      const figures = page.getByRole("region", { name: "Support", exact: true });
      await figures.waitFor();
      await page.unroute(REPORT);

      await pick(page, select(page, "Period"), "Last year");
      await page.waitForURL(/period=last-year/);
      await pick(page, select(page, "Period"), "Custom dates");
      const from = page.getByLabel("From", { exact: true });
      await type(page, from, "2026-03-31");
      await type(page, page.getByLabel("To", { exact: true }), "2026-03-01");
      await page.keyboard.press("Enter");
      await page.getByRole("search").getByRole("alert").waitFor();
      await fits(page);
      await snap(page, `report-dates-${width}`);
      await type(page, from, "2020-01-01");
      await type(page, page.getByLabel("To", { exact: true }), "2020-01-31");
      await page.keyboard.press("Enter");
      await figures.getByText("No tickets in this period").waitFor();
      await fits(page);
      await snap(page, `report-empty-${width}`);

      const mend = await fail(page, REPORT, "req-report");
      await page.goto(at(`/reports?${MARCH}`));
      await page.getByRole("main").getByRole("alert").filter({ hasText: "req-report" }).waitFor();
      assert.equal(await figures.count(), 0, "a failure is not empty");
      await fits(page);
      await mend();
      await press(page, page.getByRole("button", { name: "Try again" }));
      await figures.waitFor();
      const shown = await figures.locator("dl > div").evaluateAll((nodes) => nodes.map((node) => [...node.querySelectorAll("dt > span, dd")].map((part) => part.textContent)));
      assert.deepEqual(shown, [
        ["Tickets", "4", "3 resolved by now"],
        ["First reply", "30 minutes", "Median of 3 tickets"],
        ["Time to solve", "3.3 hours", "Median of 3 tickets"],
        ["Targets met", "50%", "2 met, 2 missed"],
      ]);
      const rows = (name) => page.getByRole("region", { name, exact: true }).locator("tbody tr").evaluateAll((nodes) => nodes.map((node) => [...node.children].map((cell) => cell.textContent)));
      assert.deepEqual(await rows("By priority"), [
        ["Urgent", "0", "—", "—", "—", "—"],
        ["High", "2", "20 minutes", "50% (1 of 2)", "1.7 hours", "100% (1 of 1)"],
        ["Normal", "1", "50 minutes", "—", "5 hours", "—"],
        ["Low", "1", "—", "—", "3.3 hours", "0% (0 of 1)"],
      ]);
      assert.deepEqual((await rows("By assignee")).map(([name, count]) => [name, count]), [["Rae", "2"], ["Otto", "1"], ["Unassigned", "1"]]);
      await fits(page);
      await snap(page, `report-${width}`);
      const about = page.getByRole("button", { name: "What targets met means" });
      await press(page, about);
      await page.getByText("Of the first reply and solution targets that are decided").waitFor();
      await fits(page);
      await snap(page, `report-meaning-${width}`, {});
      await page.keyboard.press("Escape");
      assert.ok(await hasFocus(about));
      // The table scrolls within itself and takes the keyboard.
      await tabTo(page, page.getByRole("region", { name: "By priority, table" }));
    });
  }

  await t.test("AC-SUP-008 AC-SUP-012 a role without tickets, and one that only reads them", async (t) => {
    const role = async (name, member, permissions) => {
      const { id } = await one("insert into custom_roles (workspace_id, name, created_by_membership_id) values ($1, $2, $3) returning id", [ws.id, name, members.Olive]);
      for (const permission of permissions) await admin.query("insert into custom_role_grants (workspace_id, role_id, permission, scope) values ($1, $2, $3, $4)", [ws.id, id, permission, isScopedPermission(permission) ? "ALL" : null]);
      await admin.query("update workspace_memberships set role = 'CUSTOM', custom_role_id = $2 where id = $1", [member, id]);
    };
    await role("No support", members.Sol, ["members.read", "contacts.read", "deals.read", "workspace.settings.read"]);
    await role("Reader", members.Otto, ["members.read", "tickets.read", "contacts.read", "workspace.settings.read"]);
    const open4 = (await one("select id from tickets where subject = 'Keys stay where they are'")).id;
    for (const width of widths) {
      const page = await open(t, Sol, width);
      const asked = [];
      page.on("request", (request) => {
        if (/\/(tickets|support)(\/|\?|$)/.test(new URL(request.url()).pathname + new URL(request.url()).search) && request.url().includes("/api/")) asked.push(request.url());
      });
      for (const [path, heading, name] of [["/tickets", "Tickets", "queue"], [`/tickets/${open4}`, "Ticket", "detail"]]) {
        await page.goto(at(path));
        await page.getByRole("heading", { name: heading, level: 1, exact: true }).waitFor();
        await page.getByText("Your role in this workspace can't see tickets. Ask an owner or admin if you need to.").waitFor();
        await fits(page);
        await snap(page, `${name}-no-permission-${width}`);
      }
      await page.goto(at("/settings/support"));
      await page.getByRole("heading", { name: "Page not found" }).waitFor();
      await page.goto(at("/reports?view=support"));
      await page.getByRole("tab", { name: "Funnel" }).waitFor();
      assert.equal(await page.getByRole("tab", { name: "Support" }).count(), 0);
      assert.equal(await page.getByRole("navigation").getByRole("link", { name: "Tickets" }).count(), 0);
      assert.deepEqual(asked, [], "nothing of the tickets is asked for");

      const reader = await open(t, Otto, width);
      await reader.goto(at("/tickets?view=open"));
      await queue(reader).waitFor();
      assert.equal(await reader.getByRole("button", { name: "New ticket" }).count(), 0);
      await reader.goto(at(`/tickets/${open4}`));
      await reader.getByRole("heading", { name: "Keys stay where they are", level: 1 }).waitFor();
      for (const name of ["Edit subject", "Resolve", "Close ticket", "Set to open"]) assert.equal(await reader.getByRole("button", { name, exact: true }).count(), 0, name);
      assert.equal(await select(reader, "Assignee").count(), 0);
      await fits(reader);
      await snap(reader, `detail-read-only-${width}`);
      await reader.goto(at("/tickets?view=closed"));
      await reader.getByRole("heading", { name: "No closed tickets" }).waitFor();
    }
  });

  await t.test("AC-SUP-012 a workspace without the module says so, and its other screens do without tickets", async (t) => {
    await admin.query("insert into platform_modules (key, availability, version) values ('support', 'PLANNED', 1)");
    try {
      for (const width of widths) {
        const page = await open(t, Olive, width);
        for (const path of ["/tickets", "/settings/support"]) {
          await page.goto(at(path));
          await page.getByRole("heading", { name: "This isn't part of your plan" }).waitFor();
          await fits(page);
        }
        await snap(page, `closed-${width}`);
        await page.goto(at("/reports?view=support"));
        await page.getByRole("tab", { name: "Funnel" }).waitFor();
        assert.equal(await page.getByRole("tab", { name: "Support" }).count(), 0);
        await page.goto(at("/settings/inboxes"));
        await press(page, page.getByRole("button", { name: "Actions for Help desk" }));
        await page.getByRole("menuitem", { name: "Edit…" }).waitFor();
        assert.equal(await page.getByRole("menuitem", { name: "Tickets…" }).count(), 0);
      }
    } finally {
      await admin.query("delete from platform_modules where key = 'support'");
    }
  });

  assert.deepEqual(errors, [], "no script error on any page");
});
