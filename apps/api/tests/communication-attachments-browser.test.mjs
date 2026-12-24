import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { Attachments } from "../dist/communication/attachments.js";
import { Sending } from "../dist/communication/sending.js";
import { MailboxSync } from "../dist/communication/sync.js";
import { FileSettling } from "../dist/files/settling.js";
import { EventConsumer } from "../dist/platform/public.js";
import { FAKEMAIL_SECRET, fakeMailbox } from "./fake-mailbox.mjs";
import { fakeScanner, samples } from "./file-samples.mjs";
import { client, startStack } from "./stack.mjs";
import { startWeb } from "./web-server.mjs";
import { freePort } from "./free-port.mjs";

const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const W = "/api/v1/workspaces/{workspaceId}";

// TC-COM-009 (browser part) AC-COM-022: attaching files to a reply and a new email, every state of a file in the
// composer and in the thread, by role, with the keyboard, at 1440 and 390 px. The jobs are run by the test itself.
test("TC-COM-009 files of emails in Chromium", async (t) => {
  const blobDir = mkdtempSync(join(tmpdir(), "folio-mail-files-ui-"));
  const scanner = await fakeScanner();
  const settings = { BLOB_DIR: blobDir, CLAMAV_HOST: "127.0.0.1", CLAMAV_PORT: String(scanner.port), FILE_MAX_MIB: "2", FILE_WORKSPACE_MIB: "20" };
  Object.assign(process.env, settings, { SECRET_KEYS: `1:${randomBytes(32).toString("base64")}`, SECRET_KEY_CURRENT: "1", FAKEMAIL_APP_ID: "fake-app", FAKEMAIL_WEBHOOK_SECRET: FAKEMAIL_SECRET });
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_mail_files_ui_test");
  cleanup.push(
    () => rmSync(blobDir, { recursive: true, force: true }),
    () => scanner.close(),
    () => {
      for (const name of Object.keys(settings)) delete process.env[name];
    },
  );
  const fake = fakeMailbox();
  const app = await createApp(fake.TestRoot);
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const base = await app.getUrl();
  const call = await client(base);

  const owner = await user("Priya Nair");
  const hana = await user("Hana Kobayashi");
  const ws = await workspace("Lantern Bay Supply", [{ user: owner, role: "OWNER" }, { user: hana, role: "REP" }]);
  const [ownerId, hanaId] = ws.memberships;
  const send = async (method, rest, as, body, status = 200, values = {}) => {
    const template = `${W}${rest}`;
    const path = Object.entries({ workspaceId: ws.id, ...values }).reduce((p, [k, v]) => p.replace(`{${k}}`, v), template);
    const res = await call(method, template, { path, as, ...(body ? { body } : {}) });
    assert.equal(res.status, status, JSON.stringify(res.body));
    return res.body?.data;
  };
  const started = await send("POST", "/channel-accounts/connect", owner, { provider: "fakemail", kind: "SHARED" });
  const state = new URL(started.authorizationUrl).searchParams.get("state");
  await fetch(`${base}/api/v1/oauth/fakemail/callback?${new URLSearchParams({ state, code: "sales" })}`, { redirect: "manual", headers: { Cookie: owner.cookie } });
  const [shared] = await send("GET", "/channel-accounts", owner);
  const inbox = await send("POST", "/inboxes", owner, { name: "Sales inbox" }, 201);
  const fed = await send("PUT", "/inboxes/{inboxId}/channels", owner, { expectedVersion: inbox.version, channelAccountIds: [shared.id] }, 200, { inboxId: inbox.id });
  await send("PUT", "/inboxes/{inboxId}/members", owner, { expectedVersion: fed.version, membershipIds: [ownerId, hanaId] }, 200, { inboxId: inbox.id });
  const contact = await send("POST", "/contacts", hana, { firstName: "Mei", lastName: "Tanaka", email: "mei.tanaka@harborline.test" }, 201);

  const row = async (query, params) => (await admin.query(query, params)).rows[0];
  const scanAll = async () => {
    for (const file of (await admin.query("select id, workspace_id from files where scan_status = 'PENDING' and name <> 'Still checking.pdf'")).rows) await app.get(FileSettling).scan({ workspaceId: file.workspace_id, id: file.id }).catch(() => {});
  };
  const attachTo = async (name, bytes) => {
    const body = new FormData();
    body.append("file", new Blob([bytes]), name);
    const template = `${W}/{parentType}/{parentId}/files`;
    const res = await call("POST", template, { path: template.replace("{workspaceId}", ws.id).replace("{parentType}", "contacts").replace("{parentId}", contact.id), as: hana, body, headers: { "Idempotency-Key": crypto.randomUUID() } });
    assert.equal(res.status, 201, JSON.stringify(res.body));
  };
  await attachTo("Price list 2027.pdf", samples.pdf);
  await attachTo("Warehouse.png", samples.png);
  // The one that no check ever reaches.
  await attachTo("Still checking.pdf", samples.pdf);
  await scanAll();

  const incoming = ["Liner drawing.pdf", "Dock photo.png", "setup.exe", "Lost.pdf", "virus.txt"];
  const contents = [samples.pdf, samples.png, Buffer.from("MZ"), null, Buffer.from("MALWARE")];
  const mail = fake.mail({
    from: { address: "mei.tanaka@harborline.test", name: "Mei Tanaka" },
    to: [{ address: shared.address }],
    subject: "Liner sizes for January",
    text: "Drawing and photo attached. Could you confirm the liner sizes?",
    threadId: "t-1",
    attachments: incoming.map((name, index) => ({ externalId: `f${index}`, name, size: contents[index]?.length ?? 48_213 })),
  });
  for (const [index, content] of contents.entries()) fake.inbound.contents.set(`${mail.externalId}/f${index}`, content);
  fake.box(shared.address).push(mail);
  await app.get(MailboxSync).sync({ workspaceId: ws.id, accountId: shared.id });
  for (const event of (await admin.query("select id, workspace_id from outbox_events where type = 'platform.inbound-received'")).rows) {
    await app.get(EventConsumer).consume({ eventId: event.id, handler: "platform.inbound-process", workspaceId: event.workspace_id });
  }
  const fetchAll = async () => {
    for (const { id } of (await admin.query("select id from message_attachments where state = 'WAITING'")).rows) await app.get(Attachments).fetch({ workspaceId: ws.id, id });
  };
  const deliver = async () => {
    const { id } = await row("select id from messages where status = 'QUEUED' order by created_at desc limit 1");
    await app.get(Sending).send({ workspaceId: ws.id, messageId: id });
    return fake.outbound.calls.at(-1).mail;
  };

  const web = await startWeb(new URL(base).port);
  cleanup.push(() => web.close());
  process.env.WEB_ORIGIN = web.origin;
  const browser = await chromium.launch();
  cleanup.push(() => browser.close());
  const errors = [];
  const open = async (who, width = 1440) => {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: "en-GB", reducedMotion: "reduce", acceptDownloads: true });
    await context.addCookies([{ name: "folio_access", value: who.cookie.split("=")[1], url: web.origin, httpOnly: true, sameSite: "Lax" }]);
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    // Listening from the start, so that a key press can't open the dialog before Playwright takes it over.
    page.on("filechooser", () => {});
    return page;
  };
  const snap = async (page, name) => {
    if (shots) await page.screenshot({ path: join(shots, `mail-files-${name}.png`), fullPage: true });
  };
  const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  const toast = (page, text) => page.getByRole("status").filter({ hasText: text }).waitFor();
  const focused = (locator) => locator.evaluate((node) => node === document.activeElement);
  const openThread = async (page) => {
    await page.goto(`${web.origin}/w/${ws.id}/inbox?view=open`);
    await page.getByRole("link", { name: /Liner sizes for January/ }).click();
    const thread = page.getByRole("region", { name: "Liner sizes for January" });
    await thread.getByRole("form", { name: "Reply" }).waitFor();
    return thread;
  };
  const file = (name, buffer = samples.pdf) => ({ name, mimeType: "application/octet-stream", buffer });
  const choose = async (page, form, ...files) => {
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), form.getByRole("button", { name: "Attach files" }).click()]);
    await chooser.setFiles(files);
  };
  const attached = (form, name) => form.getByRole("list", { name: "Attached files" }).getByRole("listitem").filter({ hasText: name });
  const uploads = (form, name) => form.getByRole("list", { name: "Uploads" }).getByRole("listitem").filter({ hasText: name });
  const received = (thread) => thread.getByRole("article").filter({ hasText: "Drawing and photo attached" }).getByRole("list", { name: "Attachments" });

  await t.test("a received email shows each file as it arrives, and only clean ones download", async () => {
    const page = await open(hana);
    const thread = await openThread(page);
    const list = received(thread);
    assert.equal(await list.getByText("Fetching…").count(), 5);
    assert.equal(await list.getByRole("link").count(), 0);
    await snap(page, "waiting-1440");
    await fetchAll();
    await list.getByText("Checking…").first().waitFor();
    await scanAll();
    await list.getByRole("link", { name: "Liner drawing.pdf" }).waitFor();
    const item = (name) => list.getByRole("listitem").filter({ hasText: name });
    await item("setup.exe").getByText("Not kept").waitFor();
    await item("virus.txt").getByText("Blocked: malware found").waitFor();
    await item("Lost.pdf").getByText("Not available").waitFor();
    assert.equal(await list.getByRole("link").count(), 2);
    assert.equal(await list.getByRole("button", { name: /^Delete/ }).count(), 0, "a Rep does not delete");
    const [download] = await Promise.all([page.waitForEvent("download"), list.getByRole("link", { name: "Liner drawing.pdf" }).press("Enter")]);
    assert.equal(download.suggestedFilename(), "Liner drawing.pdf");
    assert.deepEqual(readFileSync(await download.path()), samples.pdf);
    await snap(page, "received-1440");
    fake.inbound.contents.set(`${mail.externalId}/f3`, samples.pdf);
    await item("Lost.pdf").getByRole("button", { name: "Fetch again: Lost.pdf" }).press("Enter");
    await item("Lost.pdf").getByText("Fetching…").waitFor();
    await fetchAll();
    await scanAll();
    await list.getByRole("link", { name: "Lost.pdf" }).waitFor();
  });

  await t.test("keyboard: a file is attached, checked, holds the reply back until then, and is sent", async () => {
    const page = await open(hana);
    const thread = await openThread(page);
    const form = thread.getByRole("form", { name: "Reply" });
    await form.getByLabel("Message", { exact: true }).fill("The offer is attached.");
    await page.keyboard.press("Tab");
    const button = form.getByRole("button", { name: "Attach files" });
    assert.ok(await focused(button), "next after the message");
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.keyboard.press("Enter")]);
    await chooser.setFiles(file("Offer Harborline.pdf"));
    await attached(form, "Offer Harborline.pdf").getByText("Checking…").waitFor();
    await form.getByRole("button", { name: "Send" }).press("Enter");
    await form.getByRole("alert").filter({ hasText: "Wait until every file is checked for malware" }).waitFor();
    assert.ok(await focused(button), "focus goes to what holds it back");
    assert.equal((await row("select count(*)::int n from messages where status is not null")).n, 0, "nothing was sent");
    await snap(page, "checking-1440");
    await scanAll();
    await form.getByRole("status").filter({ hasText: "Offer Harborline.pdf: Ready to send." }).waitFor({ state: "attached" });
    assert.equal(await form.getByRole("alert").count(), 0, "the message goes by itself");
    await form.getByRole("button", { name: "Send" }).press("Enter");
    await toast(page, "Reply queued");
    assert.equal(await form.getByRole("list", { name: "Attached files" }).count(), 0, "the next reply starts without it");
    const card = thread.getByRole("article").filter({ hasText: "The offer is attached." });
    await card.getByRole("link", { name: "Offer Harborline.pdf" }).waitFor();
    const sent = await deliver();
    assert.deepEqual(sent.attachments.map(({ name }) => name), ["Offer Harborline.pdf"]);
    await card.getByText("Sent", { exact: true }).waitFor();
    await snap(page, "sent-1440");
  });

  await t.test("refused, blocked, failed and too large files say so and hold the reply back", async () => {
    const page = await open(hana);
    const thread = await openThread(page);
    const form = thread.getByRole("form", { name: "Reply" });
    await form.getByLabel("Message", { exact: true }).fill("Not yet");
    await choose(page, form, file("tool.exe"), file("empty.txt", Buffer.alloc(0)), file("huge.txt", Buffer.alloc(1024 * 1024 + 1, 97)), file("infected.txt", Buffer.from("MALWARE")));
    await uploads(form, "tool.exe").getByText(/type of file is not accepted/).waitFor();
    await uploads(form, "empty.txt").getByText("The file is empty.").waitFor();
    await uploads(form, "huge.txt").getByText(/The limit is 1 MB/).waitFor();
    await attached(form, "infected.txt").waitFor();
    await scanAll();
    await attached(form, "infected.txt").getByText("Blocked: malware found").waitFor();
    await form.getByRole("button", { name: "Send" }).click();
    await form.getByRole("alert").filter({ hasText: "A file was not attached. Try it again or dismiss it." }).waitFor();
    await snap(page, "refused-1440");
    for (const name of ["tool.exe", "empty.txt", "huge.txt"]) await form.getByRole("button", { name: `Dismiss ${name}` }).click();
    await form.getByRole("button", { name: "Send" }).click();
    await form.getByRole("alert").filter({ hasText: "Remove the files that can’t be sent." }).waitFor();
    await form.getByRole("button", { name: "Remove infected.txt" }).press("Enter");
    assert.ok(await focused(form.getByRole("button", { name: "Attach files" })), "focus is not lost with the row");
    assert.equal(await form.getByRole("alert").count(), 0);

    await page.route("**/email-attachments", (route) => route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { code: "UNAVAILABLE", message: "x", requestId: "req-up-1" } }) }), { times: 1 });
    await choose(page, form, file("Again.pdf"));
    await uploads(form, "Again.pdf").getByText("Reference: req-up-1").waitFor();
    await form.getByRole("button", { name: "Try again: Again.pdf" }).click();
    await attached(form, "Again.pdf").waitFor();

    const part = Buffer.alloc(600 * 1024, 97);
    await choose(page, form, file("one.txt", part), file("two.txt", part));
    await attached(form, "two.txt").waitFor();
    await form.getByRole("button", { name: "Send" }).click();
    await form.getByRole("alert").filter({ hasText: "This mailbox can send up to 1 MB in one email." }).waitFor();
    for (const name of ["one.txt", "two.txt", "Again.pdf"]) await form.getByRole("button", { name: `Remove ${name}` }).click();
    await form.getByText("Up to 1 MB in all").waitFor();
    // The server is told too: nothing of them stays.
    for (let i = 0; i < 40 && (await row("select count(*)::int n from message_attachments where message_id is null")).n > 0; i += 1) await page.waitForTimeout(100);
    assert.equal((await row("select count(*)::int n from message_attachments where message_id is null")).n, 0);
  });

  await t.test("files of the contact are copied from Folio, and a refused one keeps the choice", async () => {
    const page = await open(hana);
    const thread = await openThread(page);
    const form = thread.getByRole("form", { name: "Reply" });
    await page.route("**/contacts/*/files*", (route) => route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { code: "UNAVAILABLE", message: "x", requestId: "req-pick-1" } }) }));
    await form.getByRole("button", { name: "From Folio" }).press("Enter");
    const dialog = page.getByRole("dialog", { name: "Attach files from Folio" });
    await dialog.getByText("Reference: req-pick-1").waitFor();
    await page.unroute("**/contacts/*/files*");
    await dialog.getByRole("button", { name: "Try again" }).click();
    const group = dialog.getByRole("region", { name: "Mei Tanaka" });
    await group.getByRole("checkbox", { name: /Price list 2027\.pdf/ }).waitFor();
    assert.ok(await group.getByRole("checkbox", { name: /Still checking\.pdf/ }).isDisabled());
    assert.ok(await dialog.getByRole("button", { name: "Attach file" }).isDisabled());
    await group.getByRole("checkbox", { name: /Price list 2027\.pdf/ }).press("Space");
    await group.getByText("Warehouse.png").click();
    await snap(page, "picker-1440");
    let copies = 0;
    await page.route("**/email-attachments/from-file", (route) => {
      copies += 1;
      return copies === 2 ? route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { code: "UNAVAILABLE", message: "x", requestId: "req-copy-1" } }) }) : route.continue();
    });
    await dialog.getByRole("button", { name: "Attach 2 files" }).click();
    await dialog.getByRole("alert").filter({ hasText: "Warehouse.png was not attached." }).waitFor();
    assert.deepEqual([await group.getByRole("checkbox", { name: /Price list/ }).isChecked(), await group.getByRole("checkbox", { name: /Warehouse/ }).isChecked()], [false, true]);
    await dialog.getByRole("button", { name: "Attach file" }).click();
    await dialog.waitFor({ state: "detached" });
    await attached(form, "Warehouse.png").waitFor();
    assert.equal(await form.getByRole("list", { name: "Attached files" }).getByRole("listitem").count(), 2, "each once");
    await form.getByLabel("Message", { exact: true }).fill("Prices and the hall.");
    await scanAll();
    await form.getByText("Checking…").first().waitFor({ state: "detached" });
    await form.getByRole("button", { name: "Send" }).click();
    await toast(page, "Reply queued");
    assert.deepEqual((await deliver()).attachments.map(({ name }) => name), ["Price list 2027.pdf", "Warehouse.png"]);
  });

  await t.test("390 px: a new email from the contact's page carries one of its files", async () => {
    const page = await open(hana, 390);
    await page.goto(`${web.origin}/w/${ws.id}/contacts/${contact.id}`);
    await page.getByRole("tab", { name: "Emails" }).click();
    await page.getByRole("button", { name: "New email" }).click();
    const dialog = page.getByRole("dialog", { name: "New email" });
    await dialog.getByRole("button", { name: "From Folio" }).click();
    const picker = page.getByRole("dialog", { name: "Attach files from Folio" });
    await picker.getByRole("region", { name: "This contact" }).getByText("Price list 2027.pdf").click();
    await snap(page, "picker-390");
    await picker.getByRole("button", { name: "Attach file" }).click();
    await attached(dialog, "Price list 2027.pdf").waitFor();
    await choose(page, dialog, file("A very long file name that a customer might really use for a signed framework agreement 2027.pdf"));
    await attached(dialog, "framework agreement").waitFor();
    await snap(page, "new-email-390");
    assert.ok(await fits(page));
    await page.keyboard.press("Escape");
    await page.getByRole("alertdialog", { name: "Discard your changes?" }).getByRole("button", { name: "Keep editing" }).click();
    await scanAll();
    await dialog.getByLabel("Subject", { exact: true }).fill("Prices 2027");
    await dialog.getByLabel("Message", { exact: true }).fill("Here they are.");
    await dialog.getByText("Checking…").first().waitFor({ state: "detached" });
    await dialog.getByRole("button", { name: "Send" }).click();
    await toast(page, "Email queued");
    assert.equal((await deliver()).attachments.length, 2);
    const thread = await openThread(page);
    await received(thread).getByText("Blocked: malware found").waitFor();
    assert.ok(await fits(page));
    await snap(page, "thread-390");
  });

  await t.test("an Owner deletes a file from an email; its name stays", async () => {
    const page = await open(owner);
    const thread = await openThread(page);
    const list = received(thread);
    const photo = list.getByRole("listitem").filter({ hasText: "Dock photo.png" });
    await photo.getByRole("button", { name: "Delete Dock photo.png" }).press("Enter");
    const confirm = page.getByRole("alertdialog", { name: "Delete this file from Folio?" });
    await snap(page, "delete-1440");
    await page.route("**/email-attachments/*", (route) => route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { code: "UNAVAILABLE", message: "x", requestId: "req-del-1" } }) }), { times: 1 });
    await confirm.getByRole("button", { name: "Delete file" }).click();
    await confirm.getByText("Reference: req-del-1").waitFor();
    await confirm.getByRole("button", { name: "Delete file" }).click();
    await toast(page, "Dock photo.png was deleted.");
    await photo.getByText("Deleted", { exact: true }).waitFor();
    assert.equal(await photo.getByRole("link").count(), 0);
  });

  await t.test("a mailbox that can't send files offers none", async () => {
    const page = await open(hana);
    await page.route("**/channel-accounts/sending", async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      await route.fulfill({ response, json: { ...body, data: body.data.map((account) => ({ ...account, maxAttachmentBytes: 0 })) } });
    });
    const thread = await openThread(page);
    assert.equal(await thread.getByRole("button", { name: "Attach files" }).count(), 0);
  });

  assert.deepEqual(errors, []);
});
