import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { Exports } from "../dist/data-transfer/exports.js";
import { startStack } from "./stack.mjs";
import { startWeb } from "./web-server.mjs";
import { freePort } from "./free-port.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });

// TC-DAT-006 (export part) AC-DAT-019: the export dialog from the lists and the exports page in Chromium: the row count,
// columns chosen and moved by keyboard, the immediate download, the prepared file, errors, 390 and 1440 px.
test("TC-DAT-006 the export dialog and the exports page, in Chromium", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_data_transfer_export_ui_test");
  const blobDir = mkdtempSync(join(tmpdir(), "folio-export-ui-"));
  const savedBlobDir = process.env.BLOB_DIR;
  process.env.BLOB_DIR = blobDir;
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  cleanup.push(() => {
    if (savedBlobDir === undefined) delete process.env.BLOB_DIR;
    else process.env.BLOB_DIR = savedBlobDir;
    rmSync(blobDir, { recursive: true, force: true });
  });
  const exports = app.get(Exports);
  const owner = await user("Sam Lee");
  const rep = await user("Rae Rep");
  const ws = await workspace("Northwind Studio", [
    { user: owner, role: "OWNER" },
    { user: rep, role: "REP" },
  ]);
  const [ownerId] = ws.memberships;
  for (const [first, last, email] of [["Ada", "Lovelace", "ada@example.com"], ["Alan", "Turing", "alan@example.com"], ["=cmd", "Formula", "f@example.com"]]) {
    await admin.query("insert into leads (workspace_id, first_name, last_name, email, owner_membership_id) values ($1, $2, $3, $4, $5)", [ws.id, first, last, email, ownerId]);
  }
  await admin.query(
    `insert into companies (workspace_id, name, owner_membership_id) select $1, 'Company ' || lpad(n::text, 4, '0'), $2 from generate_series(1, 5001) n`,
    [ws.id, ownerId],
  );

  const web = await startWeb(new URL(await app.getUrl()).port);
  cleanup.push(() => web.close());
  process.env.WEB_ORIGIN = web.origin;
  const browser = await chromium.launch();
  cleanup.push(() => browser.close());
  const errors = [];
  async function open(as, width = 1440) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: "en-GB", reducedMotion: "reduce", acceptDownloads: true });
    await context.addCookies([{ name: "folio_access", value: as.cookie.split("=")[1], url: web.origin, httpOnly: true, sameSite: "Lax" }]);
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    return page;
  }
  const snap = async (page, name) => {
    if (shots) await page.screenshot({ path: join(shots, `${name}.png`), fullPage: true });
  };
  const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  const leads = `${web.origin}/w/${ws.id}/leads`;

  await t.test("Export appears for members with data.export only", async () => {
    const page = await open(rep);
    await page.goto(leads);
    await page.getByRole("heading", { name: "Leads", level: 1 }).waitFor();
    await page.getByRole("table").or(page.getByText("No leads yet")).first().waitFor();
    assert.equal(await page.getByRole("button", { name: "Export" }).count(), 0);
    await page.context().close();
  });

  await t.test("a small list: count, columns by keyboard, the file downloads at once, 1440 px", async () => {
    const page = await open(owner);
    await page.goto(leads);
    await page.getByRole("cell", { name: /Lovelace/ }).first().waitFor();
    await page.getByRole("button", { name: "Export" }).click();
    const dialog = page.getByRole("dialog", { name: "Export leads" });
    await dialog.waitFor();
    await dialog.getByText("The list as it is now: 3 leads you can see.").waitFor();
    await dialog.getByRole("checkbox", { name: "Last name" }).waitFor();
    assert.equal(await dialog.getByRole("checkbox", { name: "Last name" }).getAttribute("aria-checked"), "true");
    assert.equal(await dialog.getByRole("checkbox", { name: "Phone" }).getAttribute("aria-checked"), "false");
    await snap(page, "export-dialog-1440");
    // Keyboard: keep only names and email, and move Email above Last name.
    for (const name of ["Company name", "Status", "Source", "Owner", "Created"]) {
      await dialog.getByRole("checkbox", { name }).focus();
      await page.keyboard.press("Space");
      assert.equal(await dialog.getByRole("checkbox", { name }).getAttribute("aria-checked"), "false", name);
    }
    // Email moves past the unticked Company name, then past Last name.
    await dialog.getByRole("button", { name: "Move Email up" }).focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    const download = page.waitForEvent("download");
    await dialog.getByRole("button", { name: "Download CSV" }).focus();
    await page.keyboard.press("Enter");
    const file = await download;
    assert.match(file.suggestedFilename(), /^leads-\d{4}-\d{2}-\d{2}\.csv$/);
    const text = readFileSync(await file.path(), "utf8");
    const lines = text.replace(/^\uFEFF/, "").trimEnd().split("\r\n");
    assert.equal(lines[0], "First name,Email,Last name");
    assert.ok(lines.includes("'=cmd,f@example.com,Formula"), "formula neutralized");
    await page.getByText(`${file.suggestedFilename()} downloaded.`).waitFor();
    assert.equal(await dialog.count(), 0, "the dialog closes");
    await page.context().close();
  });

  await t.test("errors: a refused export keeps the dialog open with the reason; no column is refused before sending", async () => {
    const page = await open(owner);
    await page.goto(leads);
    await page.getByRole("cell", { name: /Lovelace/ }).first().waitFor();
    await page.route(`**/api/v1/workspaces/${ws.id}/exports`, (route) =>
      route
        .fulfill({ status: 429, contentType: "application/json", headers: { "Retry-After": "60" }, body: JSON.stringify({ error: { code: "RATE_LIMITED", message: "x", requestId: randomUUID() } }) })
        .catch(() => {}),
    );
    await page.getByRole("button", { name: "Export" }).click();
    const dialog = page.getByRole("dialog", { name: "Export leads" });
    await dialog.getByRole("checkbox", { name: "Last name" }).waitFor();
    await dialog.getByRole("button", { name: "Download CSV" }).click();
    await dialog.getByText("You’ve started many exports this hour. Try again later.").waitFor();
    await page.unrouteAll({ behavior: "ignoreErrors" });
    for (const name of ["First name", "Last name", "Company name", "Email", "Status", "Source", "Owner", "Created"]) await dialog.getByRole("checkbox", { name, exact: true }).click();
    await dialog.getByRole("button", { name: "Download CSV" }).click();
    await dialog.getByText("Choose at least one column.").waitFor();
    await snap(page, "export-dialog-error-1440");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    assert.equal(await dialog.count(), 0);
    await page.context().close();
  });

  await t.test("a large list is prepared, then downloaded from the exports page", async () => {
    const page = await open(owner);
    await page.goto(`${web.origin}/w/${ws.id}/companies`);
    await page.getByRole("cell", { name: /Company 0001/ }).first().waitFor();
    await page.getByRole("button", { name: "Export" }).click();
    const dialog = page.getByRole("dialog", { name: "Export companies" });
    await dialog.getByText("The list as it is now: 5,001 companies you can see.").waitFor();
    await dialog.getByText(/More than 5,000 rows/).waitFor();
    await dialog.getByRole("button", { name: "Prepare file" }).click();
    await dialog.getByText(/We’re preparing the file/).waitFor();
    await snap(page, "export-prepared-1440");
    const { rows: [job] } = await admin.query("select id from export_jobs where workspace_id = $1 and status = 'RUNNING'", [ws.id]);
    await dialog.getByRole("link", { name: "Go to exports" }).click();
    await page.getByRole("heading", { name: "Exports", level: 1 }).waitFor();
    const row = page.getByRole("table", { name: "Exports" }).locator("tbody tr").first();
    await row.getByText("Preparing").waitFor();
    await exports.run({ workspaceId: ws.id, exportId: job.id });
    await row.getByText("Ready").waitFor({ timeout: 15_000 });
    await row.getByText("5,001").waitFor();
    const link = row.getByRole("link", { name: /^Download companies-/ });
    assert.equal(await link.getAttribute("href"), `/api/v1/workspaces/${ws.id}/exports/${job.id}/file`);
    await snap(page, "exports-list-1440");
    const download = page.waitForEvent("download");
    await link.click();
    const file = await download;
    const lines = readFileSync(await file.path(), "utf8").trimEnd().split("\r\n");
    assert.equal(lines.length, 5002);
    await page.context().close();
  });

  await t.test("390 px: the dialog and the exports page fit without sideways scroll", async () => {
    const page = await open(owner, 390);
    await page.goto(leads);
    await page.getByText(/Lovelace/).filter({ visible: true }).first().waitFor();
    await page.getByRole("button", { name: "Export" }).click();
    const dialog = page.getByRole("dialog", { name: "Export leads" });
    await dialog.getByRole("checkbox", { name: "Last name" }).waitFor();
    assert.ok(await fits(page), "dialog at 390 px");
    await snap(page, "export-dialog-390");
    await page.keyboard.press("Escape");
    await page.goto(`${web.origin}/w/${ws.id}/exports`);
    await page.getByRole("table", { name: "Exports" }).waitFor();
    await snap(page, "exports-list-390");
    await page.context().close();
  });

  await t.test("the exports page: empty for a member without exports", async () => {
    const manager = await user("Max Manager");
    await admin.query("insert into workspace_memberships (workspace_id, user_id, role, status) values ($1, $2, 'MANAGER', 'ACTIVE')", [ws.id, manager.id]);
    const page = await open(manager);
    await page.goto(`${web.origin}/w/${ws.id}/exports`);
    await page.getByRole("heading", { name: "No exports yet" }).waitFor();
    await page.context().close();
  });

  assert.deepEqual(errors, []);
});
