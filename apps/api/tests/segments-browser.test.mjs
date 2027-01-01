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
      await page.getByText("Your role in this workspace can't work with segments.").waitFor();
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
