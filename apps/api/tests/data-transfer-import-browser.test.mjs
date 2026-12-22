import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { startStack } from "./stack.mjs";
import { startWeb } from "./web-server.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });

const csv = [
  "First name,Surname,E-mail,Mobile,Notes",
  "Ada,Lovelace,ada@example.com,,Met at the expo",
  "Alan,Turing,alan@example.com,+44 20 7946 0000,",
  "Grace,Hopper,,+1 212 555 0100,Asked for pricing",
].join("\n");

// TC-DAT-006 (import part) AC-DAT-017: the import wizard's upload and mapping steps in Chromium. Loading, empty, error
// and success states, the entry from the lists, resuming a job, cancelling, keyboard only, 390 and 1440 px.
test("TC-DAT-006 the import wizard, steps 1 and 2, in Chromium", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_data_transfer_import_ui_test");
  const app = await createApp();
  await app.listen(0, "127.0.0.1");
  cleanup.push(() => app.close());
  const owner = await user("Sam Lee");
  const rep = await user("Rae Rep");
  const ws = await workspace("Northwind Studio", [
    { user: owner, role: "OWNER" },
    { user: rep, role: "REP" },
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
    await page.getByText("expo-leads.csv · 3 rows. Nothing is saved until you confirm.").waitFor();
    assert.equal(await page.locator("[aria-current=step]").textContent(), "2Map columns");
    await page.context().close();
  });

  await t.test("step 2: suggestions, the required-field rule, saving, resuming, 1440 px", async () => {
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
    await page.getByRole("button", { name: "Save mapping" }).click();
    await page.getByRole("alert").filter({ hasText: "Map the required fields before you continue." }).waitFor();
    // Two columns on one field are refused on the row.
    await choose(page, "Notes", "Email");
    await choose(page, "Surname", "Last name");
    await page.getByRole("button", { name: "Save mapping" }).click();
    await page.getByText("Email is mapped to more than one column.").first().waitFor();
    await choose(page, "Notes", "Don’t import");
    await snap(page, "import-map-1440");
    // Keyboard: open the Notes field and keep it ignored, then save with Enter.
    await field(page, "Notes").focus();
    await page.keyboard.press("Enter");
    await page.getByRole("option", { name: "Don’t import" }).waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Save mapping" }).focus();
    await page.keyboard.press("Enter");
    await page.getByText("Mapping saved. Checking the rows is the next step.").waitFor();
    const { rows: [saved] } = await admin.query("select status, mapping from import_jobs where id = $1", [jobId]);
    assert.equal(saved.status, "MAPPED");
    assert.deepEqual(saved.mapping.columns.filter((column) => column.field).map((column) => column.field), ["firstName", "lastName", "email", "phone"]);
    assert.equal(saved.mapping.defaultOwnerMembershipId, null);
    // Leaving and coming back resumes at the mapping.
    await page.reload();
    await field(page, "Surname").waitFor();
    assert.equal(await field(page, "Surname").textContent(), "Last name");
    assert.equal(await page.getByRole("combobox", { name: "Owner when the file has none" }).textContent(), "Sam Lee (you) · Owner");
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

  await t.test("cancelling asks first, then shows the cancelled import", async () => {
    const page = await open(owner);
    await page.goto(`${wizard}?job=${jobId}`);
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
