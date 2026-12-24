import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { startWorker } from "../dist/worker.js";
import { fakeScanner, samples } from "./file-samples.mjs";
import { startStack } from "./stack.mjs";
import { startWeb } from "./web-server.mjs";
import { freePort } from "./free-port.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const MIB = 1024 * 1024;

// TC-FIL-004 Browser, AC-FIL-010: every state of the Files panel with the real API, worker and file store, by role, with
// the keyboard, at 390 and 1440 px.
test("TC-FIL-004 files in Chromium", async (t) => {
  const blobDir = mkdtempSync(join(tmpdir(), "folio-files-ui-"));
  const scanner = await fakeScanner();
  const settings = { BLOB_DIR: blobDir, CLAMAV_HOST: "127.0.0.1", CLAMAV_PORT: String(scanner.port), FILE_MAX_MIB: "12", FILE_WORKSPACE_MIB: "20", WORKER_HEALTH_PORT: "0" };
  Object.assign(process.env, settings);
  const { admin, user, workspace, redisCommand, cleanup } = await startStack(t, "folio_files_ui_test", { mail: true });
  cleanup.push(
    () => rmSync(blobDir, { recursive: true, force: true }),
    () => scanner.close(),
    () => {
      for (const name of Object.keys(settings)) delete process.env[name];
    },
  );
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const worker = await startWorker();
  cleanup.push(() => worker.close());
  const people = [await user("Amara Okafor"), await user("Hana Kobayashi"), await user("Priya Nair")];
  const [owner, rep, viewer] = people;
  const ws = await workspace("Lantern Bay Supply", [{ user: owner, role: "OWNER" }, { user: rep, role: "REP" }, { user: viewer, role: "REP" }]);
  const [ownerId, repId, viewerId] = ws.memberships;
  const one = async (query, params) => (await admin.query(query, params)).rows[0];
  const role = (await one("insert into custom_roles (workspace_id, name, created_by_membership_id) values ($1, 'Deal viewer', $2) returning id", [ws.id, ownerId])).id;
  await admin.query(
    "insert into custom_role_grants (workspace_id, role_id, permission, scope) values ($1, $2, 'deals.read', 'ALL'), ($1, $2, 'members.read', null), ($1, $2, 'workspace.settings.read', null)",
    [ws.id, role],
  );
  await admin.query("update workspace_memberships set role = 'CUSTOM', custom_role_id = $2 where id = $1", [viewerId, role]);
  const pipeline = (await one("insert into pipelines (workspace_id, name) values ($1, 'Sales') returning id", [ws.id])).id;
  const stage = (await one("insert into pipeline_stages (workspace_id, pipeline_id, name, category, probability, position) values ($1, $2, 'Proposal', 'OPEN', 60, 1) returning id", [ws.id, pipeline])).id;
  const dealId = (await one(
    "insert into deals (workspace_id, pipeline_id, stage_id, title, amount, owner_membership_id, sort_order) values ($1, $2, $3, 'Cold-chain packaging pilot', 42750, $4, 1024) returning id",
    [ws.id, pipeline, stage, repId],
  )).id;
  const companyId = (await one("insert into companies (workspace_id, name, owner_membership_id) values ($1, 'Atlas Freight Partners', $2) returning id", [ws.id, repId])).id;
  const contactId = (await one("insert into contacts (workspace_id, first_name, last_name, email, owner_membership_id) values ($1, 'Kwame', 'Mensah', 'kwame@atlas.test', $2) returning id", [ws.id, repId])).id;
  const leadId = (await one("insert into leads (workspace_id, first_name, last_name, email, owner_membership_id) values ($1, 'Ines', 'Carvalho', 'ines@atlas.test', $2) returning id", [ws.id, repId])).id;

  const web = await startWeb(new URL(await app.getUrl()).port);
  cleanup.push(() => web.close());
  process.env.WEB_ORIGIN = web.origin;
  const browser = await chromium.launch();
  cleanup.push(() => browser.close());
  const errors = [];
  const open = async (as, width = 1440) => {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: "en-US", reducedMotion: "reduce", acceptDownloads: true });
    await context.addCookies([{ name: "folio_access", value: as.cookie.split("=")[1], url: web.origin, httpOnly: true, sameSite: "Lax" }]);
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    // Playwright takes over the file dialog only while something listens. Listening from the start means a key press
    // cannot open the dialog before that has taken effect.
    page.on("filechooser", () => {});
    return page;
  };
  const page = await open(rep);
  t.beforeEach(() => redisCommand("FLUSHDB").catch(() => {}));
  const snap = async (name, on = page) => {
    if (shots) await on.screenshot({ path: join(shots, `files-${name}.png`), fullPage: true });
  };
  const address = (path) => `${web.origin}/w/${ws.id}/${path}`;
  const api = "**/api/v1/workspaces/*/deals/*/files*";
  const panel = (on = page) => on.getByRole("region", { name: "Files" });
  const row = (name, on = page) => panel(on).getByRole("list", { name: "Files" }).getByRole("listitem").filter({ hasText: name });
  const uploads = (on = page) => panel(on).getByRole("list", { name: "Uploads" });
  const openFiles = async (path, on = page) => {
    await on.goto(address(path));
    await on.getByRole("tab", { name: "Files" }).click();
    await panel(on).waitFor();
  };
  const attach = async (files, on = page) => {
    const [chooser] = await Promise.all([on.waitForEvent("filechooser"), panel(on).getByRole("button", { name: "Attach file" }).click()]);
    await chooser.setFiles([files].flat());
  };
  const file = (name, buffer = samples.pdf) => ({ name, mimeType: "application/octet-stream", buffer });
  const failing = (code, status, details) => (route) =>
    route.fulfill({ status, contentType: "application/json", body: JSON.stringify({ error: { code, message: "x", requestId: "req-files", ...(details && { details }) } }) });
  const focused = (locator) => locator.evaluate((node) => node === document.activeElement);
  const noSideScroll = async (on = page) => assert.equal(await on.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true, "nothing scrolls sideways");

  await t.test("loading, a failed load and an empty panel", async () => {
    let release;
    await page.route(api, async (route) => {
      await new Promise((resolve) => {
        release = resolve;
      });
      await failing("UNAVAILABLE", 503)(route);
    });
    await openFiles(`deals/${dealId}`);
    await panel().getByText("Loading files").waitFor();
    assert.equal(await panel().getByText("No files on this deal").count(), 0, "not called empty before the answer");
    await snap("loading");
    release();
    await panel().getByRole("alert").filter({ hasText: "Reference: req-files" }).waitFor();
    await page.unroute(api);
    await panel().getByRole("button", { name: "Try again" }).click();
    await panel().getByText("No files on this deal yet").waitFor();
    await panel().getByText("PDF, images, text, CSV and Office files up to 12 MB.").waitFor();
    await snap("empty");
  });

  await t.test("a file is attached with the keyboard, checked and downloaded", async () => {
    scanner.mode = "hold";
    const button = panel().getByRole("button", { name: "Attach file" });
    await page.getByRole("tab", { name: "Files" }).focus();
    await page.keyboard.press("Tab");
    assert.ok(await focused(button), "the button is the first stop of the panel");
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.keyboard.press("Enter")]);
    await chooser.setFiles(file("Cold-chain pilot proposal v3.pdf"));
    const proposal = row("Cold-chain pilot proposal v3.pdf");
    await proposal.getByText("Checking…").waitFor();
    await proposal.getByText("Hana Kobayashi").waitFor();
    assert.equal(await proposal.getByRole("link").count(), 0, "no download before the check");
    await uploads().waitFor({ state: "detached" });
    while (scanner.held.length === 0) await new Promise((resolve) => setTimeout(resolve, 50));
    scanner.release();
    await proposal.getByText("Ready").waitFor();
    await page.getByRole("status").filter({ hasText: "Cold-chain pilot proposal v3.pdf: Ready." }).waitFor({ state: "attached" });
    const [download] = await Promise.all([page.waitForEvent("download"), proposal.getByRole("link").click()]);
    assert.equal(download.suggestedFilename(), "Cold-chain pilot proposal v3.pdf");
    assert.deepEqual(readFileSync(await download.path()), samples.pdf);
  });

  await t.test("progress, cancel and files that are refused", async () => {
    let held;
    await page.route(api, async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      await new Promise((resolve) => {
        held = resolve;
      });
      await route.continue().catch(() => {});
    });
    await attach([file("Dock photo.png", samples.png), file("Second photo.png", samples.png), file("Site photos dock 4.zip"), file("empty.csv", Buffer.alloc(0)), file("Huge.txt", Buffer.alloc(13 * MIB, 97))]);
    await uploads().getByRole("progressbar", { name: "Upload of Dock photo.png" }).waitFor();
    await uploads().getByRole("listitem").filter({ hasText: "Second photo.png" }).getByText("Waiting…").waitFor();
    await uploads().getByText("Site photos dock 4.zip was not attached").waitFor();
    await uploads().getByText("This type of file is not accepted.").waitFor();
    await uploads().getByText("The file is empty.").waitFor();
    await uploads().getByText("The file is 13 MB. The limit is 12 MB.").waitFor();
    assert.equal(await uploads().getByRole("button", { name: /^Try again/ }).count(), 0, "sending these again cannot help");
    await snap("uploading");
    await uploads().getByRole("button", { name: "Cancel Second photo.png" }).click();
    assert.ok(await focused(panel().getByRole("heading", { name: "Files" })), "focus stays in the panel");
    for (const name of ["Site photos dock 4.zip", "empty.csv", "Huge.txt"]) await uploads().getByRole("button", { name: `Dismiss ${name}` }).click();
    while (!held) await new Promise((resolve) => setTimeout(resolve, 50));
    held();
    await row("Dock photo.png").getByText("Ready").waitFor();
    assert.equal(await row("Second photo.png").count(), 0);
    await uploads().waitFor({ state: "detached" });
    await page.unroute(api);

    // Named like a PDF, but something else: only the server can tell.
    await attach(file("Invoice.pdf", samples.png));
    await uploads().getByText("The content does not match the name.").waitFor();
    await uploads().getByRole("button", { name: "Dismiss Invoice.pdf" }).click();
  });

  await t.test("a dropped file is attached, and one dropped beside the zone does not replace the page", async () => {
    const drop = async (on, name) => {
      const data = await page.evaluateHandle((fileName) => {
        const transfer = new DataTransfer();
        transfer.items.add(new File(["name,amount\n"], fileName));
        return transfer;
      }, name);
      await on.dispatchEvent("dragover", { dataTransfer: data });
      return on.evaluate((node, dataTransfer) => !node.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer })), data);
    };
    await drop(panel().getByRole("group", { name: "Attach files" }), "Dropped.csv");
    await row("Dropped.csv").getByText("Ready").waitFor();
    assert.equal(await drop(panel().getByRole("heading", { name: "Files" }), "Beside.csv"), true, "the browser does not open it");
    assert.equal(await row("Beside.csv").count(), 0);
  });

  await t.test("a lost answer and a second try attach one file", async () => {
    await page.route(api, async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      await route.fetch();
      await route.abort("connectionreset");
    });
    await attach(file("Delivery terms.docx.pdf"));
    const failed = uploads().getByRole("listitem").filter({ hasText: "Delivery terms.docx.pdf was not attached" });
    await failed.getByText("Check your connection and try again.").waitFor();
    await page.unroute(api);
    await failed.getByRole("button", { name: "Try again" }).click();
    await uploads().waitFor({ state: "detached" });
    await row("Delivery terms.docx.pdf").getByText("Ready").waitFor();
    assert.equal(await row("Delivery terms.docx.pdf").count(), 1);
  });

  await t.test("a blocked file, a failed check and the retry", async () => {
    await attach(file("Shipping label scan.txt", Buffer.from("MALWARE")));
    const blocked = row("Shipping label scan.txt");
    await blocked.getByText("Blocked: malware found").waitFor();
    await blocked.getByText("the content was deleted").waitFor();
    assert.equal(await blocked.getByRole("link").count(), 0);
    await blocked.getByRole("button", { name: "Actions for Shipping label scan.txt" }).click();
    assert.deepEqual(await page.getByRole("menuitem").allTextContents(), ["Delete…"]);
    await page.keyboard.press("Escape");

    scanner.mode = "hold";
    await attach(file("Rate card.csv", samples.csv));
    const rates = row("Rate card.csv");
    await rates.getByText("Checking…").waitFor();
    await admin.query("update files set scan_status = 'FAILED' where name = 'Rate card.csv'");
    await rates.getByText("Check failed").waitFor();
    scanner.release();
    await snap("states");
    await page.route("**/rescan", failing("UNAVAILABLE", 503));
    await rates.getByRole("button", { name: "Check again" }).click();
    await rates.getByRole("alert").getByText("Reference: req-files").waitFor();
    await page.unroute("**/rescan");
    await rates.getByRole("button", { name: "Check again" }).click();
    await rates.getByText("Ready").waitFor();
  });

  await t.test("rename and delete with the keyboard", async () => {
    const menu = (name) => row(name).getByRole("button", { name: `Actions for ${name}` });
    const dialog = page.getByRole("dialog", { name: "Rename file" });
    const choose = async (name, item) => {
      await menu(name).focus();
      await page.keyboard.press("Enter");
      await page.getByRole("menuitem", { name: item }).focus();
      await page.keyboard.press("Enter");
    };
    await choose("Dock photo.png", "Rename…");
    const name = dialog.getByRole("textbox", { name: "Name" });
    assert.equal(await name.inputValue(), "Dock photo");
    assert.ok(await focused(name));
    await dialog.getByText("The ending .png stays as it is.").waitFor();
    await name.fill("");
    await page.keyboard.press("Enter");
    await dialog.getByText("Enter a name.").waitFor();
    assert.ok(await focused(name));
    await name.fill("Dock 4, loading bay");
    await dialog.getByText("Enter a name.").waitFor({ state: "detached" });
    await snap("rename");
    await page.keyboard.press("Enter");
    await dialog.waitFor({ state: "detached" });
    await page.getByRole("status").filter({ hasText: "Renamed to Dock 4, loading bay.png." }).waitFor();
    await row("Dock 4, loading bay.png").waitFor();

    // Someone else renames it meanwhile: nothing is overwritten.
    await choose("Dock 4, loading bay.png", "Rename…");
    await admin.query("update files set version = version + 1, name = 'Bay 4.png' where name = 'Dock 4, loading bay.png'");
    await name.fill("Mine");
    await page.keyboard.press("Enter");
    await dialog.getByText("Someone else changed this file, so nothing was saved.").waitFor();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await row("Bay 4.png").waitFor();

    await choose("Bay 4.png", "Delete…");
    const confirm = page.getByRole("alertdialog", { name: "Delete this file?" });
    await confirm.getByText("Bay 4.png").waitFor();
    assert.ok(await focused(confirm.getByRole("button", { name: "Cancel" })));
    await snap("delete");
    await confirm.getByRole("button", { name: "Delete file" }).click();
    await confirm.waitFor({ state: "detached" });
    await row("Bay 4.png").waitFor({ state: "detached" });
    assert.ok(await focused(panel().getByRole("heading", { name: "Files" })));
  });

  await t.test("a file larger than 10 MB arrives whole, and a full workspace says so", async () => {
    await attach(file("Large.txt", Buffer.alloc(11 * MIB, 97)));
    await row("Large.txt").getByText("Ready").waitFor({ timeout: 60_000 });
    await row("Large.txt").getByText("11 MB").waitFor();
    assert.equal((await one("select byte_size from files where name = 'Large.txt'")).byte_size, String(11 * MIB));
    await attach(file("Larger.txt", Buffer.alloc(10 * MIB, 97)));
    await uploads().getByText("The workspace's file storage is full.").waitFor();
    await uploads().getByRole("button", { name: "Try again: Larger.txt" }).waitFor();
    await uploads().getByRole("button", { name: "Dismiss Larger.txt" }).click();
  });

  await t.test("every kind of record has its files, at 390 px too", async () => {
    const phone = await open(rep, 390);
    for (const [path, name] of [[`leads/${leadId}`, "lead"], [`contacts/${contactId}`, "contact"], [`companies/${companyId}`, "company"]]) {
      await openFiles(path, phone);
      await panel(phone).getByText(`No files on this ${name} yet.`).waitFor();
      await attach(file(`${name}.pdf`), phone);
      await row(`${name}.pdf`, phone).getByText("Ready").waitFor();
      await noSideScroll(phone);
    }
    await snap("phone-company", phone);
    await openFiles(`deals/${dealId}`, phone);
    await row("Large.txt", phone).waitFor();
    await noSideScroll(phone);
    await snap("phone-deal", phone);
    const small = await panel(phone).getByRole("button").evaluateAll((buttons) => buttons.map((button) => button.getBoundingClientRect()).filter((box) => box.width < 24 || box.height < 24).length);
    assert.equal(small, 0, "every button is large enough to touch");
    await phone.context().close();
  });

  await t.test("a failed refresh keeps the list", async () => {
    await openFiles(`deals/${dealId}`);
    await row("Large.txt").waitFor();
    await page.route(api, (route) => (route.request().method() === "GET" ? failing("UNAVAILABLE", 503)(route) : route.continue()));
    await attach(file("Late.pdf"));
    await panel().getByText("Could not refresh. Showing what was loaded earlier.").waitFor();
    await row("Large.txt").waitFor();
    await page.unroute(api);
    await panel().getByRole("button", { name: "Try again" }).first().click();
    await row("Late.pdf").waitFor();
  });

  await t.test("who may only look, an archived deal, and a server without files", async () => {
    const other = await open(viewer);
    await openFiles(`deals/${dealId}`, other);
    await row("Large.txt", other).getByRole("link").waitFor();
    assert.equal(await panel(other).getByRole("button").count(), 0, "nothing to attach, rename or delete");
    await snap("viewer", other);
    await other.context().close();

    await admin.query("update deals set archived_at = now() where id = $1", [dealId]);
    await openFiles(`deals/${dealId}`);
    await row("Large.txt").waitFor();
    assert.equal(await panel().getByRole("button").count(), 0);
    await admin.query("update deals set archived_at = null where id = $1", [dealId]);

    await page.route(api, async (route) => {
      const answer = await route.fetch();
      const body = await answer.json();
      await route.fulfill({ response: answer, json: { ...body, upload: { ...body.upload, offered: false, allowed: false } } });
    });
    await openFiles(`deals/${dealId}`);
    await panel().getByText("Files can’t be attached yet").waitFor();
    await page.unroute(api);
  });

  await t.test("storage in the settings, and the audit log", async () => {
    const admins = await open(owner);
    await admins.goto(address("settings"));
    const storage = admins.getByRole("region", { name: "Storage" });
    await storage.getByText(/^11(\.\d)? MB of 20 MB$/).waitFor();
    await snap("storage", admins);
    await admins.goto(address("settings/audit"));
    await admins.getByText("Blocked a file with malware").first().waitFor();
    await admins.getByText("Attached a file").first().waitFor();
    await admins.context().close();
    await page.goto(address("settings"));
    await page.getByRole("textbox", { name: "Workspace name" }).waitFor();
    assert.equal(await page.getByRole("region", { name: "Storage" }).count(), 0, "a rep does not see it");
  });

  assert.deepEqual(errors, []);
});
