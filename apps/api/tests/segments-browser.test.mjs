import assert from "node:assert/strict";
import { test } from "node:test";
import { createApp } from "../dist/app.js";
import { freePort } from "./free-port.mjs";
import { startStack } from "./stack.mjs";
import { ticketPages } from "./ticket-pages.mjs";
import { focusWithin, hasFocus, settled } from "./ui-ready.mjs";

const LIST = "**/api/v1/workspaces/*/segments";
const COUNTS = "**/api/v1/workspaces/*/segments/counts";
const COUNT = "**/api/v1/workspaces/*/segments/count";

// TC-MKT-001 on the screen: the page of segments and its form, worked by keyboard at 390 and 1440 px, with what they say
// while they load, fail, are refused or are not the member's to see.
test("TC-MKT-001 AC-MKT-001 segments in Chromium", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_segments_ui_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const [olga, rae] = [await user("Olga Owner"), await user("Rae Rep")];
  const ws = await workspace("Segment Co", [{ user: olga, role: "OWNER" }, { user: rae, role: "REP" }]);
  const [ownerId, raeId] = ws.memberships;
  const { errors, open, at, snap, fits, hold, fail, until, tabTo, press, type, pick, select, toast } = await ticketPages({ base: await app.getUrl(), ws, cleanup }, "segments");
  for (const name of ["Clark", "Clarkson", "Dent"]) {
    await admin.query("insert into contacts (workspace_id, last_name, email, owner_membership_id) values ($1, $2, $3, $4)", [ws.id, name, `${name}@client.test`, raeId]);
  }
  await admin.query("insert into leads (workspace_id, last_name, email, owner_membership_id) values ($1, 'Smith', 'smith@client.test', $2)", [ws.id, raeId]);
  const filter = (value) => ({ op: "and", children: [{ field: "lastName", operator: "contains", value }] });
  const add = async (name, condition = filter("clark")) =>
    (await admin.query("insert into segments (workspace_id, name, entity, filter, created_by_membership_id) values ($1, $2, 'CONTACT', $3, $4) returning id", [ws.id, name, condition, ownerId])).rows[0].id;
  const stored = async () => (await admin.query("select name, filter, version from segments order by name")).rows;
  t.beforeEach(() => admin.query("delete from segments"));

  const newButton = (page) => page.getByRole("button", { name: "New segment" });
  const rows = (page) => page.getByRole("table", { name: "Segments" }).locator("tbody tr");
  const peopleIn = (page, name) => rows(page).filter({ hasText: name }).locator("td").nth(3);
  const live = (dialog, text) => dialog.getByRole("status").filter({ hasText: text }).waitFor();
  const look = async (page, name, options) => {
    await fits(page);
    await snap(page, name, options);
  };
  /** Opens a segment's form and waits until it has the focus, which a key pressed earlier would lose again. */
  const edit = async (page, name) => {
    await press(page, page.getByRole("button", { name: `Edit ${name}` }));
    const dialog = page.getByRole("dialog", { name: "Edit segment" });
    assert.ok(await focusWithin(dialog));
    return dialog;
  };
  const save = (dialog) => dialog.getByRole("button", { name: "Save segment" });

  for (const width of [1440, 390]) {
    await t.test(`AC-MKT-001 at ${width} px: loading, failing, empty, a new segment with its live count, and deleting it, by keyboard`, async (t) => {
      const page = await open(t, olga, width);
      const release = await hold(page, LIST);
      await page.goto(at("/segments"));
      await page.getByRole("status").filter({ hasText: "Loading segments" }).waitFor();
      assert.equal(await page.getByText("No segments yet").count(), 0, "nothing is claimed before the answer");
      await look(page, `loading-${width}`);
      release();
      await page.getByRole("heading", { name: "No segments yet" }).waitFor();
      await page.unroute(LIST);
      await look(page, `empty-${width}`);
      assert.equal(await page.getByRole("main").getByText(/campaign/i).count(), 0, "nothing promises campaigns");

      const mend = await fail(page, LIST, "req-segments");
      await page.reload();
      await page.getByRole("alert").filter({ hasText: "req-segments" }).waitFor();
      await look(page, `error-${width}`);
      await mend();
      await press(page, page.getByRole("button", { name: "Try again" }));
      await page.getByRole("heading", { name: "No segments yet" }).waitFor();

      await page.evaluate(() => document.activeElement?.blur());
      await tabTo(page, newButton(page));
      await page.keyboard.press("Enter");
      const dialog = page.getByRole("dialog", { name: "New segment" });
      assert.ok(await focusWithin(dialog));
      await settled(dialog);
      await live(dialog, "Finish the conditions to see who matches");
      // Nothing filled in: both parts say so, and the keyboard goes to the first.
      await press(page, save(dialog));
      const name = dialog.getByRole("textbox", { name: "Name", exact: true });
      await dialog.getByText("Enter a name.").waitFor();
      assert.ok(await hasFocus(name));
      assert.equal(await name.getAttribute("aria-invalid"), "true");
      await look(page, `refused-${width}`, {});
      await page.keyboard.type("The Clarks");
      await pick(page, select(dialog, "Field 1"), "Last name");
      const value = dialog.getByRole("textbox", { name: "Value 1" });
      const answer = await hold(page, COUNT, "POST");
      await type(page, value, "clark");
      await live(dialog, "Counting…");
      answer();
      await live(dialog, "2 contacts match now");
      await type(page, value, "nobody");
      await live(dialog, "No contacts match now");
      await type(page, value, "dent");
      await live(dialog, "1 contact matches now");
      await look(page, `counted-${width}`, {});
      // Closing by accident asks first.
      await page.keyboard.press("Escape");
      const asked = page.getByRole("alertdialog", { name: "Discard your changes?" });
      assert.ok(await focusWithin(asked));
      await press(page, asked.getByRole("button", { name: "Keep editing" }));
      await asked.waitFor({ state: "detached" });
      assert.ok(await hasFocus(value), "back where the member was typing");
      await press(page, save(dialog));
      await dialog.waitFor({ state: "detached" });
      await toast(page, "“The Clarks” saved");
      await until(async () => (await peopleIn(page, "The Clarks").textContent()).replace("People now:", "").trim(), "1");
      assert.deepEqual(await stored(), [{ name: "The Clarks", filter: filter("dent"), version: 1 }]);
      assert.ok(await hasFocus(newButton(page)));
      await look(page, `list-${width}`);

      await press(page, page.getByRole("button", { name: "Delete The Clarks" }));
      const sure = page.getByRole("alertdialog", { name: "Delete this segment?" });
      assert.ok(await focusWithin(sure));
      await press(page, sure.getByRole("button", { name: "Delete segment" }));
      await page.getByRole("heading", { name: "No segments yet" }).waitFor();
      assert.ok(await hasFocus(newButton(page)), "the row's button is gone, so the focus goes to the page's");
      assert.deepEqual(await stored(), []);
    });
  }

  await t.test("AC-MKT-001 counts that fail leave the segments; a live count that fails can be tried again", async (t) => {
    await add("The Clarks");
    const page = await open(t, olga, 390);
    const mend = await fail(page, COUNTS, "req-counts");
    await page.goto(at("/segments"));
    await page.getByRole("alert").filter({ hasText: "req-counts" }).waitFor();
    assert.match(await peopleIn(page, "The Clarks").textContent(), /Not counted$/);
    await look(page, "counts-error-390");
    await mend();
    await press(page, page.getByRole("button", { name: "Try again" }));
    await until(async () => /2$/.test(await peopleIn(page, "The Clarks").textContent()), true);

    const mendLive = await fail(page, COUNT, "req-live", "POST");
    const dialog = await edit(page, "The Clarks");
    const problem = dialog.getByRole("alert").filter({ hasText: "req-live" });
    await problem.waitFor();
    assert.ok(await select(dialog, "People from").isDisabled(), "the kind of record never changes");
    await look(page, "live-error-390", {});
    await mendLive();
    await press(page, problem.getByRole("button", { name: "Try again" }));
    await live(dialog, "2 contacts match now");
  });

  for (const width of [1440, 390]) {
    await t.test(`AC-MKT-001 at ${width} px: a segment of leads built and changed by keyboard, and a condition that is not finished is refused where it is`, async (t) => {
      const page = await open(t, olga, width);
      await page.goto(at("/segments"));
      await page.getByRole("heading", { name: "No segments yet" }).waitFor();
      await press(page, newButton(page));
      const dialog = page.getByRole("dialog", { name: "New segment" });
      assert.ok(await focusWithin(dialog));
      await type(page, dialog.getByRole("textbox", { name: "Name", exact: true }), "Smith leads");
      await pick(page, select(dialog, "Field 1"), "Last name");
      await type(page, dialog.getByRole("textbox", { name: "Value 1" }), "clark");
      await live(dialog, "2 contacts match now");
      // The other kind of record has fields of its own, so the conditions start again.
      await pick(page, select(dialog, "People from"), "Leads");
      await live(dialog, "Finish the conditions to see who matches");
      await pick(page, select(dialog, "Field 1"), "Last name");
      const value = dialog.getByRole("textbox", { name: "Value 1" });
      assert.equal(await value.inputValue(), "");
      await press(page, save(dialog));
      await until(() => value.getAttribute("aria-invalid"), "true");
      assert.ok(await hasFocus(value), "the keyboard goes to the unfinished condition");
      await look(page, `condition-refused-${width}`, {});
      await page.keyboard.type("smith");
      await live(dialog, "1 lead matches now");
      await press(page, dialog.getByRole("button", { name: "Add group" }));
      const inGroup = select(dialog, "Field 2");
      assert.ok(await hasFocus(inGroup), "the new condition is next");
      await pick(page, inGroup, "Last name");
      await type(page, dialog.getByRole("textbox", { name: "Value 2" }), "nobody");
      await live(dialog, "No leads match now");
      await look(page, `group-${width}`, {});
      await press(page, dialog.getByRole("button", { name: "Remove condition 2" }));
      await live(dialog, "1 lead matches now");
      await press(page, save(dialog));
      await dialog.waitFor({ state: "detached" });
      assert.ok(await hasFocus(newButton(page)), "back where the form was opened");
      await until(async () => /1$/.test(await peopleIn(page, "Smith leads").textContent()), true);

      const again = await edit(page, "Smith leads");
      await live(again, "1 lead matches now");
      await type(page, again.getByRole("textbox", { name: "Value 1" }), "sm");
      await live(again, "1 lead matches now");
      await page.keyboard.press("Enter");
      await again.waitFor({ state: "detached" });
      assert.ok(await hasFocus(page.getByRole("button", { name: "Edit Smith leads" })), "back at the row");
      assert.deepEqual(await stored(), [{ name: "Smith leads", filter: filter("sm"), version: 2 }]);
    });

    await t.test(`AC-MKT-001 at ${width} px: a hundred segments are the most, and the last place taken by someone else is told in the form`, async (t) => {
      await admin.query("insert into segments (workspace_id, name, entity, filter, created_by_membership_id) select $1, 'Filler ' || lpad(g::text, 3, '0'), 'CONTACT', $2, $3 from generate_series(1, 99) g", [ws.id, filter("clark"), ownerId]);
      const page = await open(t, olga, width);
      await page.goto(at("/segments"));
      await rows(page).nth(98).waitFor();
      await press(page, newButton(page));
      const dialog = page.getByRole("dialog", { name: "New segment" });
      assert.ok(await focusWithin(dialog));
      const name = dialog.getByRole("textbox", { name: "Name", exact: true });
      await type(page, name, "One too many");
      await pick(page, select(dialog, "Field 1"), "Last name");
      await type(page, dialog.getByRole("textbox", { name: "Value 1" }), "clark");
      await add("Filler 100");
      await press(page, save(dialog));
      await dialog.getByRole("alert").filter({ hasText: "This workspace has 100 segments, the most it can have." }).waitFor();
      assert.ok(await hasFocus(save(dialog)));
      await until(() => dialog.evaluate((node) => {
        const alert = node.querySelector('[role="alert"]').getBoundingClientRect();
        const buttons = node.querySelector('[type="submit"]').getBoundingClientRect();
        return alert.top >= node.getBoundingClientRect().top && alert.bottom <= buttons.top;
      }), true);
      assert.equal(await name.inputValue(), "One too many");
      await look(page, `limit-${width}`, {});
      await page.keyboard.press("Escape");
      const asked = page.getByRole("alertdialog", { name: "Discard your changes?" });
      assert.ok(await focusWithin(asked));
      await press(page, asked.getByRole("button", { name: "Discard changes" }));
      await dialog.waitFor({ state: "detached" });
      await page.getByText("100 of 100 segments.").waitFor();
      assert.ok(await newButton(page).isDisabled());
      // The button that opened the form can no longer take the focus.
      assert.ok(await focusWithin(page.getByRole("main")), "the keyboard keeps a place on the page");
      await look(page, `full-${width}`, {});
      await press(page, page.getByRole("button", { name: "Delete Filler 001" }));
      const sure = page.getByRole("alertdialog", { name: "Delete this segment?" });
      assert.ok(await focusWithin(sure));
      await press(page, sure.getByRole("button", { name: "Delete segment" }));
      await sure.waitFor({ state: "detached" });
      await page.getByText("99 of 100 segments.").waitFor();
      assert.ok(await hasFocus(newButton(page)));
      assert.ok(await newButton(page).isEnabled());
      // Taking the last place disables the button that has the focus.
      await page.keyboard.press("Enter");
      const last = page.getByRole("dialog", { name: "New segment" });
      assert.ok(await focusWithin(last));
      await type(page, last.getByRole("textbox", { name: "Name", exact: true }), "The last");
      await pick(page, select(last, "Field 1"), "Last name");
      await type(page, last.getByRole("textbox", { name: "Value 1" }), "clark");
      await press(page, save(last));
      await page.getByText("100 of 100 segments.").waitFor();
      await until(() => newButton(page).isDisabled(), true);
      assert.ok(await focusWithin(page.getByRole("main")));
    });
  }

  await t.test("AC-MKT-001 deleting that fails or comes too late says so, and the keyboard keeps its place", async (t) => {
    const id = await add("The Clarks");
    await add("The Dents", filter("dent"));
    const page = await open(t, olga, 390);
    await page.goto(at("/segments"));
    await press(page, page.getByRole("button", { name: "Delete The Clarks" }));
    const sure = page.getByRole("alertdialog", { name: "Delete this segment?" });
    assert.ok(await focusWithin(sure));
    const go = sure.getByRole("button", { name: "Delete segment" });
    const mend = await fail(page, `${LIST}/*`, "req-delete", "DELETE");
    await press(page, go);
    await sure.getByRole("alert").filter({ hasText: "req-delete" }).waitFor();
    assert.ok(await hasFocus(go));
    await look(page, "delete-error-390", {});
    await mend();
    await admin.query("update segments set name = 'Theirs', version = 2 where id = $1", [id]);
    await press(page, go);
    await sure.getByRole("alert").filter({ hasText: "Someone else changed this segment." }).waitFor();
    await page.keyboard.press("Escape");
    await sure.waitFor({ state: "detached" });
    await rows(page).filter({ hasText: "Theirs" }).waitFor();
    assert.equal((await stored()).length, 2);
    // Deleted by someone else while the question is open.
    await press(page, page.getByRole("button", { name: "Delete Theirs" }));
    assert.ok(await focusWithin(sure));
    await admin.query("delete from segments where id = $1", [id]);
    await press(page, go);
    await sure.getByRole("alert").waitFor();
    await until(() => page.locator("tbody tr").count(), 1);
    await page.keyboard.press("Escape");
    await sure.waitFor({ state: "detached" });
    assert.ok(await hasFocus(newButton(page)));

    // Gone while its form is open: the row goes, what was typed stays, and closing leaves the keyboard on the page.
    const dialog = await edit(page, "The Dents");
    await live(dialog, "1 contact matches now");
    await type(page, dialog.getByRole("textbox", { name: "Name", exact: true }), "Mine");
    await admin.query("delete from segments where name = 'The Dents'");
    await press(page, save(dialog));
    await dialog.getByRole("alert").filter({ hasText: "This segment was deleted in the meantime." }).waitFor();
    await page.getByText("No segments yet").waitFor({ state: "attached" });
    await page.keyboard.press("Escape");
    const asked = page.getByRole("alertdialog", { name: "Discard your changes?" });
    assert.ok(await focusWithin(asked));
    await press(page, asked.getByRole("button", { name: "Discard changes" }));
    await dialog.waitFor({ state: "detached" });
    assert.ok(await focusWithin(page.getByRole("main")), "the row's button is gone, so the focus needs another place");
  });

  await t.test("BR-MKT-001 long names, many conditions and a failed refresh fit the page at 390 and 1440 px", async (t) => {
    const long = "W".repeat(80);
    const many = { op: "or", children: Array.from({ length: 20 }, (_, index) => ({ field: "lastName", operator: "contains", value: `${"x".repeat(60)}${index}` })) };
    await add(long, many);
    await add("The Clarks");
    for (const width of [1440, 390]) {
      const page = await open(t, olga, width);
      await page.goto(at("/segments"));
      await until(async () => /2$/.test(await peopleIn(page, "The Clarks").textContent()), true);
      await look(page, `long-${width}`);
      assert.ok((await rows(page).first().locator("td").first().boundingBox()).width >= 224, "long conditions leave the name its room");
      const remove = page.getByRole("button", { name: `Delete ${long}` });
      await press(page, remove);
      const sure = page.getByRole("alertdialog", { name: "Delete this segment?" });
      await settled(sure);
      assert.ok(await sure.evaluate((node) => node.scrollWidth <= node.clientWidth), "a long name wraps in the question");
      await look(page, `delete-long-${width}`, {});
      await page.keyboard.press("Escape");
      await sure.waitFor({ state: "detached" });
      assert.ok(await hasFocus(remove), "the focus is back where the question was asked");
      const dialog = await edit(page, long);
      await live(dialog, "No contacts match now");
      assert.ok(await dialog.getByRole("button", { name: "Add condition" }).isDisabled(), "twenty conditions are the most");
      await look(page, `twenty-${width}`, {});
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "detached" });
    }
  });

  await t.test("AC-MKT-001 someone else's change is told and not written over; what was typed stays", async (t) => {
    const id = await add("The Clarks");
    const page = await open(t, olga, 1440);
    await page.goto(at("/segments"));
    const dialog = await edit(page, "The Clarks");
    const name = dialog.getByRole("textbox", { name: "Name", exact: true });
    await live(dialog, "2 contacts match now");
    await type(page, name, "Mine");
    await admin.query("update segments set name = 'Theirs', version = 2 where id = $1", [id]);
    await press(page, save(dialog));
    await dialog.getByRole("alert").filter({ hasText: "Someone else changed this segment." }).waitFor();
    assert.ok(await hasFocus(save(dialog)));
    assert.equal(await name.inputValue(), "Mine");
    assert.equal((await stored())[0].name, "Theirs");
    await look(page, "conflict-1440", {});
  });

  await t.test("a segment whose field is gone is marked, holds nobody and can be given new conditions", async (t) => {
    await add("Old region", { op: "and", children: [{ field: "custom.region", operator: "eq", value: "North" }] });
    const page = await open(t, olga, 390);
    await page.goto(at("/segments"));
    await rows(page).getByText("Needs attention").waitFor();
    assert.match(await peopleIn(page, "Old region").textContent(), /None$/);
    await look(page, "broken-390");
    const dialog = await edit(page, "Old region");
    await dialog.getByText("The saved condition no longer works").waitFor();
    await pick(page, select(dialog, "Field 1"), "Last name");
    await type(page, dialog.getByRole("textbox", { name: "Value 1" }), "clark");
    await live(dialog, "2 contacts match now");
    await press(page, save(dialog));
    await dialog.waitFor({ state: "detached" });
    assert.deepEqual(await stored(), [{ name: "Old region", filter: filter("clark"), version: 2 }]);
  });

  await t.test("BR-MKT-010 a representative has no menu entry, and the address says why there is nothing", async (t) => {
    await add("The Clarks");
    for (const width of [1440, 390]) {
      const page = await open(t, rae, width);
      const asked = [];
      page.on("request", (request) => request.url().includes("/segments") && request.url().includes("/api/") && asked.push(request.url()));
      await page.goto(at("/segments"));
      await page.getByText("Your role in this workspace can't see segments.").waitFor();
      assert.equal(await newButton(page).count(), 0);
      assert.equal(await page.getByRole("link", { name: "Segments" }).count(), 0);
      assert.deepEqual(asked, [], "nothing is asked that would be refused");
      await look(page, `no-permission-${width}`);
    }
  });

  await t.test("BR-MKT-010 without the Marketing module the menu has no segments and the address says so", async (t) => {
    await admin.query("insert into platform_modules (key, availability) values ('marketing', 'PLANNED')");
    t.after(() => admin.query("delete from platform_modules where key = 'marketing'"));
    // The application reads the modules again after a moment; until then the page is the old one.
    const page = await open(t, olga, 1440);
    await until(async () => {
      await page.goto(at("/segments"));
      await page.getByRole("main").getByRole("heading", { level: 1 }).first().waitFor();
      return page.getByRole("link", { name: "Segments" }).count();
    }, 0);
    assert.equal(await newButton(page).count(), 0);
    await look(page, "closed-1440");
  });

  assert.deepEqual(errors, [], "no script failed");
});
