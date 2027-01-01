import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { client, startStack } from "./stack.mjs";
import { hasFocus } from "./ui-ready.mjs";
import { startWeb } from "./web-server.mjs";
import { freePort } from "./free-port.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const widths = [320, 375, 768, 1024, 1440];
const xss = "<img src=x onerror=alert(1)>";
const scriptText = "<script>window.__activityXss = 1</script>\nSecond line";
const zone = "America/New_York";
const template = [
  { name: "New", category: "OPEN", probability: 10 },
  { name: "Won", category: "WON", probability: 100 },
  { name: "Lost", category: "LOST", probability: 0 },
];
/** The time as the timeline shows it (D83): day first, the 12-hour clock with capital AM/PM, the zone's US short name. */
const shown = (iso) => {
  const instant = new Date(iso);
  const name = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "short" }).formatToParts(instant).find((p) => p.type === "timeZoneName").value;
  return new Intl.DateTimeFormat("en-GB", { timeZone: zone, day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hourCycle: "h12", timeZoneName: "short" })
    .formatToParts(instant)
    .map((p) => (p.type === "dayPeriod" ? p.value.toUpperCase() : p.type === "timeZoneName" ? name : p.value))
    .join("");
};
/** A `datetime-local` value on the workspace's wall clock. */
const wall = (date) => {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
      .formatToParts(date)
      .map((part) => [part.type, part.value]),
  );
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
};

// TC-ENG-008 Browser, for the activity part: the "Log activity" quick form with type tabs on contact, lead, company and
// deal pages; the required subject marker and field errors with nothing sent; the 5-minute rule; server and network
// failures shown in place with the input kept; a logged activity first on the timeline with its time in the workspace
// time zone; markup and script in subjects and descriptions shown as text (AC-ENG-036); the author's edit, a stale
// edit refreshed, archive by an Owner (AC-ENG-007); no actions on another member's activity for a Rep; long
// descriptions clamped with "Show more"; and no sideways page scroll from 320 to 1440 px.
test("TC-ENG-008 activities and the quick log form in Chromium", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_activities_ui_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());

  const owner = await user("Sam Lee");
  const rep = await user("Rae Rep");
  const ws = await workspace("Northwind Studio", [{ user: owner, role: "OWNER" }, { user: rep, role: "REP" }]);
  const [, repId] = ws.memberships;
  await admin.query("update workspaces set timezone = $2 where id = $1", [ws.id, zone]);
  const make = async (template, body) => {
    const res = await call("POST", `/api/v1/workspaces/{workspaceId}/${template}`, { path: `/api/v1/workspaces/${ws.id}/${template}`, as: owner, body });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return res.body.data;
  };
  const person = await make("contacts", { firstName: "Priya", lastName: "Shah", email: `${randomUUID()}@example.test`, ownerMembershipId: repId });
  const lead = await make("leads", { lastName: "Lead person", email: `${randomUUID()}@example.test`, ownerMembershipId: repId });
  const company = await make("companies", { name: "Brightside Bakery", ownerMembershipId: repId });
  const pipeline = await make("pipelines", { name: "New business", stages: template });
  const deal = await make("deals", { title: "Bakery refit", amount: "100", pipelineId: pipeline.id, stageId: pipeline.stages[0].id, ownerMembershipId: repId });
  // Setup goes through the API with the test client's Origin; the browser's Origin is configured afterwards.
  const web = await startWeb(new URL(await app.getUrl()).port);
  cleanup.push(() => web.close());
  process.env.WEB_ORIGIN = web.origin;
  const activities = async () => Number((await admin.query("select count(*) from activities where workspace_id = $1", [ws.id])).rows[0].count);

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
  /** Chooses a type tab the way a pointer user does: by its visible label. */
  const pick = (scope, name) => scope.getByRole("radio", { name }).click();
  const snap = async (page, name) => {
    if (shots) await page.screenshot({ path: join(shots, `${name}.png`), fullPage: true });
  };
  async function noOverflow(page, label, shot) {
    for (const width of widths) {
      await page.setViewportSize({ width, height: 800 });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow <= 0, `${label} overflows by ${overflow}px at ${width}px`);
      // Each type tab fits its icon and label: a squeezed tab overflows itself and the label overlaps the icon.
      const squeezed = await page.evaluate(() =>
        [...document.querySelectorAll("fieldset")]
          .filter((set) => set.querySelector("legend")?.textContent === "Activity type")
          .flatMap((set) => [...set.querySelectorAll("label")])
          .filter((tab) => tab.scrollWidth > tab.clientWidth)
          .map((tab) => tab.textContent),
      );
      assert.deepEqual(squeezed, [], `${label}: type tabs squeezed at ${width}px`);
      if (shot && (width === 320 || width === 1440)) await snap(page, `${shot}-${width}`);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  }

  // The contact page shows the Activity section with its empty state and the quick form.
  const page = await open(rep);
  await page.goto(`${web.origin}/w/${ws.id}/contacts/${person.id}`);
  const section = page.getByRole("region", { name: "Activity" });
  await section.getByText("No activity yet. Log the first call or note.").waitFor();
  const form = section.getByRole("form", { name: "Log activity" });
  const subject = form.getByLabel(/^Subject/);
  assert.equal(await form.locator("label.label-required", { hasText: "Subject" }).count(), 1, "the subject is marked required");
  assert.equal(await form.getByRole("radio", { name: "Call" }).isChecked(), true, "Call is the default type");
  await snap(page, "activity-empty-1440");

  // Required subject: an error, focus on the field, nothing sent.
  await form.getByRole("button", { name: "Log call" }).click();
  await form.getByText("Enter a subject.").waitFor();
  assert.equal(await hasFocus(subject), true);
  assert.equal(await activities(), 0);

  // The 5-minute rule is checked in the form too.
  await subject.fill("Future call");
  await form.getByLabel("When").fill(wall(new Date(Date.now() + 60 * 60_000)));
  await form.getByRole("button", { name: "Log call" }).click();
  await form.getByText("Choose a time no more than 5 minutes from now.").waitFor();
  await form.getByLabel("When").fill("1999-12-31T23:59");
  await form.getByRole("button", { name: "Log call" }).click();
  await form.getByText("Choose 1 January 2000 or later.").waitFor();
  assert.equal(await activities(), 0);

  // A field error from the server is shown on its field; a network failure in place; the input is kept.
  await form.getByLabel("When").fill(wall(new Date(Date.now() - 60 * 60_000)));
  await page.route("**/api/v1/workspaces/*/activities", (route) =>
    route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: { code: "INVALID_INPUT", message: "Check the details and try again.", requestId: "req-activity-0001", details: { subject: "Use up to 200 characters without control characters." } } }) }),
    { times: 1 },
  );
  await form.getByRole("button", { name: "Log call" }).click();
  await form.getByText("Use up to 200 characters without control characters.").waitFor();
  await page.route("**/api/v1/workspaces/*/activities", (route) => route.abort("failed"), { times: 1 });
  await form.getByRole("button", { name: "Log call" }).click();
  await form.getByRole("alert").getByText("Check your connection and try again.").waitFor();
  assert.equal(await subject.inputValue(), "Future call", "the input is kept");
  assert.equal(await activities(), 0);

  // Log a meeting whose subject and description carry markup: shown as text, first on the timeline, in the workspace zone.
  // The type tabs are a radio group: arrow keys move between them; a click on a tab chooses it. The key is held for a
  // moment, as a person's is: the arrow chooses the tab it lands on while the key is down.
  await form.getByRole("radio", { name: "Call" }).focus();
  await page.keyboard.press("ArrowRight", { delay: 80 });
  assert.equal(await form.getByRole("radio", { name: "Email" }).isChecked(), true);
  await pick(form, "Meeting");
  assert.equal(await form.getByRole("radio", { name: "Meeting" }).isChecked(), true);
  await subject.fill(xss);
  await form.getByLabel("Description").fill(scriptText);
  const when = new Date(Date.now() - 30 * 60_000);
  await form.getByLabel("When").fill(wall(when));
  await form.getByRole("button", { name: "Log meeting" }).click();
  await page.getByRole("status").getByText("Activity logged.").waitFor();
  const list = section.getByRole("list", { name: "Activities, newest first" });
  const first = list.getByRole("listitem").first();
  await first.getByText(xss, { exact: true }).waitFor();
  await first.getByText(/<script>window.__activityXss = 1<\/script>/).waitFor();
  assert.equal(await first.locator("img").count(), 0, "no element from the subject");
  assert.equal(await page.evaluate(() => window.__activityXss), undefined, "no script ran");
  const [stored] = (await admin.query("select type, subject, description, occurred_at from activities where workspace_id = $1", [ws.id])).rows;
  assert.deepEqual([stored.type, stored.subject, stored.description], ["MEETING", xss, scriptText]);
  assert.equal(stored.occurred_at.toISOString().slice(0, 16), new Date(Math.floor(when.getTime() / 60_000) * 60_000).toISOString().slice(0, 16), "the wall time was read in the workspace zone");
  await first.getByText(shown(stored.occurred_at.toISOString())).waitFor();
  assert.ok(/\s[AP]M\sE[SD]T$/.test(shown(stored.occurred_at.toISOString())), "12-hour clock and the zone abbreviation");
  assert.equal(await subject.inputValue(), "", "the form is cleared for the next one");
  await snap(page, "activity-logged-1440");

  // A second activity, logged now, comes first; the earlier one follows.
  await subject.fill("Quick note");
  await pick(form, "Note");
  await form.getByRole("button", { name: "Log note" }).click();
  await list.getByRole("listitem").first().getByText("Quick note").waitFor();
  assert.equal(await list.getByRole("listitem").count(), 2);

  // The author edits their activity.
  await list.getByRole("button", { name: "Actions for Quick note" }).click();
  await page.getByRole("menuitem", { name: "Edit…" }).click();
  let dialog = page.getByRole("dialog", { name: "Edit activity" });
  await dialog.getByLabel(/^Subject/).fill("Quick note, edited");
  await dialog.getByRole("button", { name: "Save activity" }).click();
  await page.getByRole("status").getByText("Activity saved.").waitFor();
  await list.getByText("Quick note, edited").waitFor();

  // A stale edit: someone else's change arrives first; the dialog says so and shows the latest version.
  await list.getByRole("button", { name: "Actions for Quick note, edited" }).click();
  await page.getByRole("menuitem", { name: "Edit…" }).click();
  dialog = page.getByRole("dialog", { name: "Edit activity" });
  await admin.query("update activities set subject = 'Changed elsewhere', version = version + 1 where subject = 'Quick note, edited'");
  await dialog.getByLabel(/^Subject/).fill("Mine");
  await dialog.getByRole("button", { name: "Save activity" }).click();
  await dialog.getByText("Someone changed this activity while you were editing. The latest version is shown.").waitFor();
  await page.waitForFunction(() => document.querySelector("#edit-activity-subject")?.value === "Changed elsewhere");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  assert.equal(Number((await admin.query("select count(*) from activities where subject = 'Mine'")).rows[0].count), 0);

  // A long description clamps to three lines with "Show more".
  await admin.query(
    "insert into activities (workspace_id, type, subject, description, occurred_at, contact_id, author_membership_id) values ($1, 'NOTE', 'Long note', $2, now() - interval '2 hours', $3, $4)",
    [ws.id, Array.from({ length: 12 }, (_, i) => `Line ${i + 1}`).join("\n"), person.id, ws.memberships[0]],
  );
  await page.reload();
  const long = list.getByRole("listitem").filter({ hasText: "Long note" });
  const more = long.getByRole("button", { name: "Show more" });
  await more.waitFor();
  assert.equal(await more.getAttribute("aria-expanded"), "false");
  const clamped = await long.locator("p.line-clamp-3").count();
  assert.equal(clamped, 1, "clamped to three lines");
  await more.click();
  await long.getByRole("button", { name: "Show less" }).waitFor();
  // The Rep did not write it and cannot archive: no actions on it.
  assert.equal(await long.getByRole("button", { name: /^Actions for/ }).count(), 0);
  await noOverflow(page, "contact activity", "activity-contact");

  // The Owner archives the Rep's activity: it leaves the timeline and is kept.
  const ownerPage = await open(owner);
  await ownerPage.goto(`${web.origin}/w/${ws.id}/contacts/${person.id}`);
  const ownerList = ownerPage.getByRole("region", { name: "Activity" }).getByRole("list", { name: "Activities, newest first" });
  await ownerList.getByRole("button", { name: `Actions for ${xss}` }).click();
  assert.equal(await ownerPage.getByRole("menuitem", { name: "Edit…" }).count(), 0, "only the author edits");
  await ownerPage.getByRole("menuitem", { name: "Archive…" }).click();
  await ownerPage.getByRole("alertdialog", { name: "Archive this activity?" }).getByRole("button", { name: "Archive activity" }).click();
  await ownerPage.getByRole("status").getByText("Activity archived.").waitFor();
  await ownerList.getByText("Changed elsewhere").waitFor();
  assert.equal(await ownerList.getByText(xss, { exact: true }).count(), 0);
  assert.equal(Number((await admin.query("select count(*) from activities where subject = $1 and archived_at is not null", [xss])).rows[0].count), 1);

  // The lead, company and deal pages carry the same section; one log on each.
  for (const [path, label] of [[`leads/${lead.id}`, "lead"], [`companies/${company.id}`, "company"], [`deals/${deal.id}`, "deal"]]) {
    await page.goto(`${web.origin}/w/${ws.id}/${path}`);
    const region = page.getByRole("region", { name: "Activity" });
    await region.getByText("No activity yet. Log the first call or note.").waitFor();
    const quick = region.getByRole("form", { name: "Log activity" });
    await pick(quick, "Email");
    await quick.getByLabel(/^Subject/).fill(`Emailed about the ${label}`);
    await quick.getByRole("button", { name: "Log email" }).click();
    await region.getByRole("list", { name: "Activities, newest first" }).getByText(`Emailed about the ${label}`).waitFor();
    await noOverflow(page, `${label} activity`, label === "deal" ? "activity-deal" : undefined);
  }
  assert.equal(Number((await admin.query("select count(*) from activities where type = 'EMAIL'")).rows[0].count), 3);

  assert.deepEqual(dialogs, []);
  assert.deepEqual(errors, []);
});
