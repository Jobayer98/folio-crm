import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { ImportRunner } from "../dist/data-transfer/process.js";
import { onOption } from "./controls.mjs";
import { startStack } from "./stack.mjs";
import { hasFocus } from "./ui-ready.mjs";
import { startWeb } from "./web-server.mjs";
import { freePort } from "./free-port.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });

const csv = [
  "First name,Surname,E-mail,Mobile,Notes",
  "Ada,Lovelace,ada@example.com,,Met at the expo",
  "Alan,Turing,alan@example.com,+44 20 7946 0000,",
  "Grace,Hopper,,+1 212 555 0100,Asked for pricing",
  "Alan,Turing,alan@example.com,,Second visit",
  "Bad,Address,not-an-email,,",
].join("\n");

// TC-DAT-006 (import part) AC-DAT-017 AC-DAT-018: the import wizard in Chromium, upload, mapping, review and import,
// and the imports list. Loading, empty, error and success states, the entry from the lists, resuming a job, a stopped
// import, cancelling, keyboard only, 390 and 1440 px. The worker's job is run in the test process.
test("TC-DAT-006 the import wizard and the imports list, in Chromium", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_data_transfer_import_ui_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const runner = app.get(ImportRunner);
  const owner = await user("Sam Lee");
  const rep = await user("Rae Rep");
  const manager = await user("Max Manager");
  const ws = await workspace("Northwind Studio", [
    { user: owner, role: "OWNER" },
    { user: rep, role: "REP" },
    { user: manager, role: "MANAGER" },
  ]);

  const web = await startWeb(new URL(await app.getUrl()).port);
  cleanup.push(() => web.close());
  process.env.WEB_ORIGIN = web.origin;
  const browser = await chromium.launch();
  cleanup.push(() => browser.close());
  const errors = [];
  async function open(as, width = 1440) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: "en-GB", reducedMotion: "reduce" });
    await context.addCookies([{ name: "folio_access", value: as.cookie.split("=")[1], url: web.origin, httpOnly: true, sameSite: "Lax" }]);
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    return page;
  }
  const snap = async (page, name) => {
    if (shots) await page.screenshot({ path: join(shots, `${name}.png`), fullPage: true });
  };
  const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  const wizard = `${web.origin}/w/${ws.id}/imports/new`;
  const file = (name, text) => ({ name, mimeType: "text/csv", buffer: Buffer.isBuffer(text) ? text : Buffer.from(text) });
  const field = (page, column) => page.getByRole("combobox", { name: `Folio field for ${column}` });
  const choose = async (page, column, option) => {
    await field(page, column).click();
    await page.getByRole("option", { name: option, exact: true }).click();
  };
  let jobId;

  await t.test("the lists offer Import to members with data.import only", async () => {
    const page = await open(owner);
    for (const [list, entity] of [["leads", "LEAD"], ["contacts", "CONTACT"], ["companies", "COMPANY"]]) {
      await page.goto(`${web.origin}/w/${ws.id}/${list}`);
      const link = page.getByRole("link", { name: "Import" });
      await link.waitFor();
      assert.equal(await link.getAttribute("href"), `/w/${ws.id}/imports/new?entity=${entity}`);
    }
    await page.getByRole("link", { name: "Import" }).click();
    await page.getByRole("heading", { name: "Import companies", level: 1 }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Companies" }).getAttribute("aria-pressed"), "true");
    await page.context().close();
    const repPage = await open(rep);
    await repPage.goto(`${web.origin}/w/${ws.id}/leads`);
    await repPage.getByRole("heading", { name: "Leads", level: 1 }).waitFor();
    await repPage.getByRole("table").or(repPage.getByText("No leads yet")).first().waitFor();
    assert.equal(await repPage.getByRole("link", { name: "Import" }).count(), 0);
    await repPage.goto(wizard);
    await repPage.getByText("Only Owners, Admins and Managers can import records.").waitFor();
    await repPage.context().close();
  });

  await t.test("step 1: empty, refused and valid files, keyboard only, 1440 px", async () => {
    const page = await open(owner);
    await page.goto(`${wizard}?entity=LEAD`);
    await page.getByRole("heading", { name: "Import leads", level: 1 }).waitFor();
    assert.equal(await page.locator("[aria-current=step]").textContent(), "1Upload");
    await snap(page, "import-upload-1440");
    // Keyboard: switch to Contacts and back to Leads with Enter, then send without a file.
    await page.getByRole("button", { name: "Contacts" }).focus();
    await page.keyboard.press("Enter");
    await page.getByRole("heading", { name: "Import contacts", level: 1 }).waitFor();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Enter");
    await page.getByRole("heading", { name: "Import leads", level: 1 }).waitFor();
    await page.getByRole("button", { name: "Upload and continue" }).focus();
    await page.keyboard.press("Enter");
    await page.getByRole("alert").filter({ hasText: "Choose a CSV file to import." }).waitFor();
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), "Choose file");
    // A file the server refuses keeps the person on step 1 with the reason.
    await page.locator("#import-file").setInputFiles(file("latin1.csv", Buffer.from([0x4e, 0x61, 0x6d, 0x65, 0x0a, 0x5a, 0x6f, 0xeb])));
    await page.getByText("latin1.csv").waitFor();
    await page.getByRole("button", { name: "Upload and continue" }).click();
    await page.getByRole("alert").filter({ hasText: "save it as “CSV UTF-8”" }).waitFor();
    await page.locator("#import-file").setInputFiles(file("broken.csv", "Name,Email\nAda,ada@example.com\nAlan\n"));
    await page.getByRole("button", { name: "Upload and continue" }).click();
    await page.getByRole("alert").filter({ hasText: "Line 3 can’t be read" }).waitFor();
    await snap(page, "import-upload-error-1440");
    assert.equal(Number((await admin.query("select count(*) from import_jobs")).rows[0].count), 0);
    // A file over 5 MB is refused before it is sent.
    await page.locator("#import-file").setInputFiles(file("huge.csv", Buffer.alloc(5 * 1024 * 1024 + 1, 0x61)));
    await page.getByRole("alert").filter({ hasText: "larger than 5 MB" }).waitFor();
    // A valid file moves to step 2, with the job in the address.
    await page.locator("#import-file").setInputFiles(file("expo-leads.csv", csv));
    await page.getByRole("button", { name: "Upload and continue" }).click();
    await page.waitForURL(/\?job=/);
    jobId = new URL(page.url()).searchParams.get("job");
    await page.getByText("expo-leads.csv · 5 rows. Nothing is saved until you confirm.").waitFor();
    assert.equal(await page.locator("[aria-current=step]").textContent(), "2Map columns");
    await page.context().close();
  });

  await t.test("step 2: suggestions and the required-field rule, 1440 px", async () => {
    const page = await open(owner);
    // Loading: the table's shape shows, busy, before the job's first answer.
    let release;
    const held = new Promise((resolve) => (release = resolve));
    // A request the page abandons while held is already closed when released.
    await page.route(`**/api/v1/workspaces/${ws.id}/imports/${jobId}`, async (route) => {
      await held;
      await route.continue().catch(() => {});
    });
    await page.goto(`${wizard}?job=${jobId}`);
    await page.locator("[aria-busy=true]").filter({ hasText: "Loading the import" }).waitFor();
    release();
    await field(page, "Surname").waitFor();
    await page.unrouteAll({ behavior: "ignoreErrors" });
    assert.equal(await field(page, "First name").textContent(), "First name");
    assert.equal(await field(page, "Surname").textContent(), "Last name");
    assert.equal(await field(page, "E-mail").textContent(), "Email");
    assert.equal(await field(page, "Mobile").textContent(), "Phone");
    assert.equal(await field(page, "Notes").textContent(), "Don’t import");
    assert.equal(await page.getByText("Suggested", { exact: true }).count(), 4);
    await page.getByText("Ada Lovelace").or(page.getByText("ada@example.com · alan@example.com")).first().waitFor();
    await page.getByText("Required fields are mapped: last name, and email or phone.").waitFor();
    // Unmapping the last name lists what is missing, and saving is refused without a request.
    await choose(page, "Surname", "Don’t import");
    await page.getByText("Map a column to Last name.").waitFor();
    await page.getByRole("button", { name: "Check rows" }).click();
    await page.getByRole("alert").filter({ hasText: "Map the required fields before you continue." }).waitFor();
    // Two columns on one field are refused on the row.
    await choose(page, "Notes", "Email");
    await choose(page, "Surname", "Last name");
    await page.getByRole("button", { name: "Check rows" }).click();
    await page.getByText("Email is mapped to more than one column.").first().waitFor();
    await choose(page, "Notes", "Don’t import");
    await snap(page, "import-map-1440");
    assert.equal((await admin.query("select status from import_jobs where id = $1", [jobId])).rows[0].status, "UPLOADED");
    await page.context().close();
  });

  await t.test("step 2 at 390 px: the columns stack, nothing scrolls sideways", async () => {
    const page = await open(owner, 390);
    await page.goto(`${wizard}?job=${jobId}`);
    await field(page, "Surname").waitFor();
    assert.ok(await fits(page), "no horizontal scroll at 390 px");
    await snap(page, "import-map-390");
    await page.goto(`${wizard}?entity=CONTACT`);
    await page.getByRole("button", { name: "Choose file" }).waitFor();
    assert.ok(await fits(page), "no horizontal scroll at 390 px on step 1");
    await snap(page, "import-upload-390");
    await page.context().close();
  });

  await t.test("errors: a failed read offers a retry; another member's or a missing job is not available", async () => {
    const page = await open(owner);
    let fail = true;
    await page.route(`**/api/v1/workspaces/${ws.id}/imports/${jobId}`, (route) =>
      (fail
        ? route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { code: "UNAVAILABLE", message: "x", requestId: randomUUID() } }) })
        : route.continue()
      ).catch(() => {}),
    );
    await page.goto(`${wizard}?job=${jobId}`);
    const retry = page.getByRole("button", { name: "Try again" });
    await retry.waitFor({ timeout: 20_000 });
    fail = false;
    await retry.click();
    await field(page, "Surname").waitFor();
    await page.goto(`${wizard}?job=${randomUUID()}`);
    await page.getByText("This import is not available. It may belong to someone else.").waitFor();
    await page.getByRole("link", { name: "Start a new import" }).click();
    await page.getByRole("button", { name: "Choose file" }).waitFor();
    await page.context().close();
  });

  const run = () => runner.run({ workspaceId: ws.id, jobId });
  const status = async () => (await admin.query("select status, version from import_jobs where id = $1", [jobId])).rows[0];

  await t.test("step 3: checking the rows, the review, back to mapping, keyboard only, 1440 px", async () => {
    const page = await open(owner);
    await page.goto(`${wizard}?job=${jobId}`);
    await field(page, "Surname").waitFor();
    // Keyboard: open the Notes field and keep it ignored, then check the rows with Enter.
    await field(page, "Notes").focus();
    await page.keyboard.press("Enter");
    await onOption(page);
    await page.keyboard.press("Escape");
    assert.ok(await hasFocus(field(page, "Notes")), "a closed list gives the focus back");
    await page.getByRole("button", { name: "Check rows" }).focus();
    await page.keyboard.press("Enter");
    await page.getByRole("heading", { name: "Checking 5 rows" }).waitFor();
    assert.equal(await page.locator("[aria-current=step]").textContent(), "3Review");
    await page.getByRole("progressbar", { name: "Rows checked" }).waitFor();
    const { rows: [saved] } = await admin.query("select status, mapping from import_jobs where id = $1", [jobId]);
    assert.equal(saved.status, "VALIDATING");
    assert.deepEqual(saved.mapping.columns.filter((column) => column.field).map((column) => column.field), ["firstName", "lastName", "email", "phone"]);
    assert.equal(saved.mapping.defaultOwnerMembershipId, null);
    assert.equal(Number((await admin.query("select count(*) from leads")).rows[0].count), 0, "checking creates nothing");
    await snap(page, "import-checking-1440");
    // The worker finishes; the page picks up the review without a reload.
    await run();
    await page.getByRole("button", { name: "Import 3 leads" }).waitFor();
    const metric = (label) => page.getByText(label, { exact: true }).locator("xpath=..").locator("span.text-2xl");
    assert.equal(await metric("Ready").textContent(), "3");
    assert.equal(await metric("Already in Folio").textContent(), "1");
    assert.equal(await metric("Errors").textContent(), "1");
    const issues = page.getByRole("table", { name: "Rows that won’t be imported" });
    await issues.waitFor();
    assert.equal(await issues.locator("tbody tr").count(), 2);
    await issues.getByText("Same as row 2 of the file.").waitFor();
    await issues.getByText(/^Email:/).waitFor();
    assert.equal(await page.getByRole("link", { name: "Download these rows" }).getAttribute("href"), `/api/v1/workspaces/${ws.id}/imports/${jobId}/issues.csv`);
    await snap(page, "import-review-1440");
    // Leaving and coming back resumes at the review.
    await page.reload();
    await page.getByRole("button", { name: "Import 3 leads" }).waitFor();
    // Back to mapping keeps the mapping; checking again re-runs the dry run.
    await page.getByRole("button", { name: "Back to mapping" }).click();
    await field(page, "Surname").waitFor();
    assert.equal(await field(page, "Surname").textContent(), "Last name");
    const ownerField = page.getByRole("combobox", { name: "Owner when the file has none" });
    // The name shows once the members have loaded.
    await ownerField.getByText("Sam Lee").waitFor();
    assert.equal(await ownerField.textContent(), "Sam Lee (you) · Owner");
    await page.getByRole("button", { name: "Check rows" }).click();
    await page.getByRole("heading", { name: "Checking 5 rows" }).waitFor();
    await run();
    await page.getByRole("button", { name: "Import 3 leads" }).waitFor();
    await page.context().close();
  });

  await t.test("step 3 at 390 px: the review fits, nothing scrolls sideways", async () => {
    const page = await open(owner, 390);
    await page.goto(`${wizard}?job=${jobId}`);
    await page.getByRole("button", { name: "Import 3 leads" }).waitFor();
    assert.ok(await fits(page), "no horizontal scroll at 390 px on the review");
    await snap(page, "import-review-390");
    await page.context().close();
  });

  await t.test("step 4: importing, a stopped import resumed, the result", async () => {
    const page = await open(owner);
    await page.goto(`${wizard}?job=${jobId}`);
    await page.getByRole("button", { name: "Import 3 leads" }).click();
    await page.getByRole("heading", { name: "Importing 3 leads" }).waitFor();
    assert.equal(await page.locator("[aria-current=step]").textContent(), "4Import");
    await page.getByRole("progressbar", { name: "Rows imported" }).waitFor();
    await snap(page, "import-importing-1440");
    // The import stops before the worker runs it, as when the worker restarts: the page says so and offers a resume.
    await admin.query("update import_jobs set status = 'FAILED', failure_code = 'INTERRUPTED', version = version + 1 where id = $1", [jobId]);
    await page.getByRole("heading", { name: "The import stopped" }).waitFor();
    await page.getByText("0 of 3 leads were created before it stopped.").waitFor();
    await snap(page, "import-stopped-1440");
    await page.getByRole("button", { name: "Resume import" }).focus();
    await page.keyboard.press("Enter");
    await page.getByRole("heading", { name: "Importing 3 leads" }).waitFor();
    assert.equal((await status()).status, "COMMITTING");
    await run();
    await page.getByRole("heading", { name: "Imported 3 leads" }).waitFor();
    await page.getByText("1 skipped because they are already in Folio, 1 with errors.").waitFor();
    assert.equal(Number((await admin.query("select count(*) from leads where import_job_id = $1", [jobId])).rows[0].count), 3);
    assert.equal(await page.getByRole("link", { name: "Download rows not imported" }).getAttribute("href"), `/api/v1/workspaces/${ws.id}/imports/${jobId}/issues.csv`);
    await snap(page, "import-result-1440");
    await page.getByRole("link", { name: "Go to leads" }).click();
    await page.getByRole("heading", { name: "Leads", level: 1 }).waitFor();
    await page.getByText("Lovelace").first().waitFor();
    await page.context().close();
  });

  await t.test("the imports list: the job, its status and counts, opening it, 1440 and 390 px", async () => {
    const page = await open(owner);
    await page.goto(`${web.origin}/w/${ws.id}/imports/new?job=${jobId}`);
    await page.getByRole("link", { name: "All imports" }).click();
    await page.getByRole("heading", { name: "Imports", level: 1 }).waitFor();
    const table = page.getByRole("table", { name: "Imports" });
    await table.waitFor();
    const row = table.locator("tbody tr").filter({ hasText: "expo-leads.csv" });
    await row.getByText("Completed").waitFor();
    await row.getByText("3 created · 1 skipped · 1 errors").waitFor();
    await row.getByText("Sam Lee").waitFor();
    assert.equal(await page.getByRole("link", { name: "New import" }).getAttribute("href"), `/w/${ws.id}/imports/new`);
    await snap(page, "imports-list-1440");
    await row.getByRole("link", { name: "expo-leads.csv" }).click();
    await page.getByRole("heading", { name: "Imported 3 leads" }).waitFor();
    await page.context().close();
    const narrow = await open(owner, 390);
    await narrow.goto(`${web.origin}/w/${ws.id}/imports`);
    await narrow.getByRole("table", { name: "Imports" }).waitFor();
    await snap(narrow, "imports-list-390");
    await narrow.context().close();
    // A Manager who has imported nothing sees the empty state.
    const managerPage = await open(manager);
    await managerPage.goto(`${web.origin}/w/${ws.id}/imports`);
    await managerPage.getByRole("heading", { name: "No imports yet" }).waitFor();
    await managerPage.context().close();
  });

  await t.test("cancelling asks first, then shows the cancelled import", async () => {
    const page = await open(owner);
    await page.goto(`${wizard}?entity=LEAD`);
    await page.locator("#import-file").setInputFiles(file("second.csv", csv));
    await page.getByRole("button", { name: "Upload and continue" }).click();
    await page.waitForURL(/\?job=/);
    jobId = new URL(page.url()).searchParams.get("job");
    await page.getByRole("button", { name: "Cancel import" }).click();
    const dialog = page.getByRole("alertdialog", { name: "Cancel this import?" });
    await dialog.waitFor();
    await snap(page, "import-cancel-dialog-1440");
    await dialog.getByRole("button", { name: "Cancel import" }).click();
    await page.getByRole("heading", { name: "This import was cancelled" }).waitFor();
    assert.equal((await admin.query("select status from import_jobs where id = $1", [jobId])).rows[0].status, "CANCELLED");
    await page.getByRole("link", { name: "Start a new import" }).click();
    await page.getByRole("heading", { name: "Import leads", level: 1 }).waitFor();
    await page.context().close();
  });

  assert.deepEqual(errors, []);
});
