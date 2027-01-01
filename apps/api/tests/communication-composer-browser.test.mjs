import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { Sending } from "../dist/communication/sending.js";
import { MailboxSync } from "../dist/communication/sync.js";
import { ProviderUnavailable } from "../dist/integrations/public.js";
import { EventConsumer } from "../dist/platform/public.js";
import { FAKEMAIL_SECRET, fakeMailbox } from "./fake-mailbox.mjs";
import { onOption } from "./controls.mjs";
import { drawLate, hasFocus } from "./ui-ready.mjs";
import { client, startStack } from "./stack.mjs";
import { startWeb } from "./web-server.mjs";
import { freePort } from "./free-port.mjs";

const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const W = "/api/v1/workspaces/{workspaceId}";

// TC-COM-008 (composer part) AC-COM-021: replying, templates, the failed send and its retry, a new email and the
// template list in Chromium, at 1440 and 390 px, with the keyboard for the main path.
test("TC-COM-008 the composer in Chromium", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_communication_composer_ui_test");
  process.env.SECRET_KEYS = `1:${randomBytes(32).toString("base64")}`;
  process.env.SECRET_KEY_CURRENT = "1";
  process.env.FAKEMAIL_APP_ID = "fake-app";
  process.env.FAKEMAIL_WEBHOOK_SECRET = FAKEMAIL_SECRET;
  const fake = fakeMailbox();
  const app = await createApp(fake.TestRoot);
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const base = await app.getUrl();
  const call = await client(base);
  const sender = app.get(Sending);

  const owner = await user("Priya Nair");
  const hana = await user("Hana Kobayashi");
  const ws = await workspace("Lantern Bay Supply", [{ user: owner, role: "OWNER" }, { user: hana, role: "REP" }]);
  const [, hanaId] = ws.memberships;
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
  await send("PUT", "/inboxes/{inboxId}/members", owner, { expectedVersion: fed.version, membershipIds: [hanaId] }, 200, { inboxId: inbox.id });
  await send("POST", "/contacts", hana, { firstName: "Mei", lastName: "Tanaka", email: "mei.tanaka@harborline.test" }, 201);
  fake.box(shared.address).push(fake.mail({ from: { address: "mei.tanaka@harborline.test", name: "Mei Tanaka" }, to: [{ address: shared.address }], subject: "Liner sizes for January", text: "Could you confirm the liner sizes?" }));
  await app.get(MailboxSync).sync({ workspaceId: ws.id, accountId: shared.id });
  for (const row of (await admin.query("select id, workspace_id from outbox_events where type = 'platform.inbound-received'")).rows) {
    await app.get(EventConsumer).consume({ eventId: row.id, handler: "platform.inbound-process", workspaceId: row.workspace_id });
  }

  const web = await startWeb(new URL(base).port);
  cleanup.push(() => web.close());
  process.env.WEB_ORIGIN = web.origin;
  const browser = await chromium.launch();
  cleanup.push(() => browser.close());
  const errors = [];
  const open = async (who, width = 1440) => {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: "en-GB", reducedMotion: "reduce" });
    await context.addCookies([{ name: "folio_access", value: who.cookie.split("=")[1], url: web.origin, httpOnly: true, sameSite: "Lax" }]);
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    return page;
  };
  const snap = async (page, name) => {
    if (shots) await page.screenshot({ path: join(shots, `${name}.png`), fullPage: true });
  };
  const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  const toast = (page, text) => page.getByRole("status").filter({ hasText: text }).waitFor();
  const tabTo = async (page, locator) => {
    for (let i = 0; i < 60; i += 1) {
      await page.keyboard.press("Tab");
      if (await locator.evaluate((node) => node === document.activeElement)) return;
    }
    assert.fail("never reached by Tab");
  };
  const inboxUrl = `${web.origin}/w/${ws.id}/inbox?view=open`;
  const openThread = async (page) => {
    await page.goto(inboxUrl);
    await page.getByRole("link", { name: /Liner sizes for January/ }).click();
    const thread = page.getByRole("region", { name: "Liner sizes for January" });
    await thread.getByRole("form", { name: "Reply" }).waitFor();
    return thread;
  };
  const latest = async () => (await admin.query("select id, status, body_text from messages where status is not null order by created_at desc limit 1")).rows[0];

  await t.test("templates: created with fields in My mailbox; a Rep has no choice to share", async () => {
    const page = await open(hana);
    await page.goto(`${web.origin}/w/${ws.id}/mailbox`);
    await page.getByRole("heading", { name: "No templates yet" }).waitFor();
    await page.getByRole("button", { name: "New template" }).click();
    const dialog = page.getByRole("dialog", { name: "New template" });
    assert.equal(await dialog.getByLabel("Share with everyone in the workspace").count(), 0);
    await dialog.getByRole("button", { name: "Save template" }).click();
    await dialog.getByText("Enter a name.").waitFor();
    await dialog.getByText("Write the message.").waitFor();
    await dialog.getByLabel("Name", { exact: true }).fill("Liner answer");
    await dialog.getByLabel("Subject", { exact: true }).fill("Your liners");
    await dialog.getByLabel("Message", { exact: true }).fill("Hi ");
    await dialog.getByRole("button", { name: "contact.firstName" }).click();
    await page.keyboard.type(", {{lead.firstName}}yes.");
    await snap(page, "template-dialog-1440");
    await dialog.getByRole("button", { name: "Save template" }).click();
    await toast(page, "Template “Liner answer” saved.");
    await page.getByRole("list", { name: "Email templates" }).getByText("Only you").waitFor();
    await snap(page, "templates-1440");
  });

  await t.test("keyboard only: insert a template, see what is missing, send, and see it sent", async () => {
    const page = await open(hana);
    await drawLate(page);
    const thread = await openThread(page);
    const form = thread.getByRole("form", { name: "Reply" });
    assert.equal(await form.getByLabel("To", { exact: true }).inputValue(), "mei.tanaka@harborline.test", "the reply goes to the latest sender");
    await form.getByRole("button", { name: "Send" }).press("Enter");
    await form.getByText("Write the message.").waitFor();
    await form.getByRole("combobox", { name: "Insert template" }).focus();
    await page.keyboard.press("Enter");
    await onOption(page);
    await page.keyboard.press("End");
    await onOption(page, "Liner answer");
    await page.keyboard.press("Enter");
    await form.getByText(/left these fields empty: lead\.firstName/).waitFor();
    assert.equal(await form.getByLabel("Message", { exact: true }).inputValue(), "Hi Mei, yes.");
    assert.ok(await hasFocus(form.getByLabel("Message", { exact: true })), "the keyboard goes on in the message");
    await snap(page, "reply-template-1440");
    await tabTo(page, form.getByRole("button", { name: "Send" }));
    await page.keyboard.press("Enter");
    await toast(page, "Reply queued");
    const card = thread.getByRole("article").filter({ hasText: "Hi Mei, yes." });
    await card.getByText("Queued").waitFor();
    assert.equal(await card.getAttribute("aria-label"), "Email from Hana Kobayashi", "the author, not only the mailbox");
    assert.equal(await form.getByLabel("Message", { exact: true }).inputValue(), "", "the composer empties");
    await sender.send({ workspaceId: ws.id, messageId: (await latest()).id });
    // The live signal updates the page by itself.
    await card.getByText("Sent", { exact: true }).waitFor();
  });

  await t.test("a failed send says why and is retried from the message", async () => {
    const page = await open(hana);
    const thread = await openThread(page);
    const form = thread.getByRole("form", { name: "Reply" });
    await form.getByLabel("To", { exact: true }).fill("mei.tanaka@harborline.test, nobody");
    await form.getByLabel("Message", { exact: true }).fill("Second try");
    await form.getByRole("button", { name: "Send" }).click();
    await form.getByText("Enter a valid email address.").waitFor();
    await form.getByLabel("To", { exact: true }).fill("mei.tanaka@harborline.test");
    await form.getByRole("button", { name: "Add Cc" }).click();
    await form.getByLabel("Cc", { exact: true }).fill("ops@harborline.test");
    await form.getByRole("button", { name: "Send" }).click();
    await toast(page, "Reply queued");
    const { id } = await latest();
    fake.outbound.next = () => Promise.reject(new ProviderUnavailable("down"));
    await sender.send({ workspaceId: ws.id, messageId: id });
    const card = thread.getByRole("article").filter({ hasText: "Second try" });
    await card.getByText("Not sent. The mail provider did not answer.").waitFor();
    await snap(page, "send-failed-1440");
    await card.getByRole("button", { name: "Retry" }).click();
    await toast(page, "Email queued again");
    await sender.send({ workspaceId: ws.id, messageId: id });
    await card.getByText("Sent", { exact: true }).waitFor();
    assert.deepEqual(fake.outbound.calls.at(-1).mail.cc, ["ops@harborline.test"]);
  });

  await t.test("a refused request keeps what was typed, and the note is a separate form", async () => {
    const page = await open(hana);
    const thread = await openThread(page);
    const form = thread.getByRole("form", { name: "Reply" });
    await form.getByLabel("Message", { exact: true }).fill("Keep me");
    await page.route("**/conversations/*/messages", (route) => route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { code: "UNAVAILABLE", message: "x", requestId: "req-send-1" } }) }), { times: 1 });
    await form.getByRole("button", { name: "Send" }).click();
    assert.ok((await form.getByRole("alert").textContent()).includes("req-send-1"));
    await thread.getByRole("button", { name: "Internal note" }).click();
    assert.equal(await form.isVisible(), false);
    await thread.getByRole("form", { name: "Add an internal note" }).waitFor();
    await thread.getByRole("button", { name: "Reply", exact: true }).click();
    assert.equal(await form.getByLabel("Message", { exact: true }).inputValue(), "Keep me");
  });

  await t.test("a field that the server refuses gets the focus, once it can be changed again", async () => {
    const page = await open(hana);
    await drawLate(page);
    const thread = await openThread(page);
    const form = thread.getByRole("form", { name: "Reply" });
    await form.getByLabel("Message", { exact: true }).fill("Who is this for?");
    const refusal = { code: "INVALID_INPUT", message: "x", requestId: "req-send-2", details: { body: "Too long.", "to.0": "This address can't receive email." } };
    await page.route("**/conversations/*/messages", (route) => route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: refusal }) }), { times: 1 });
    await form.getByRole("button", { name: "Send" }).press("Enter");
    await form.getByText("This address can't receive email.").waitFor();
    assert.ok(await hasFocus(form.getByLabel("To", { exact: true })), "the first refused field from the top");
    assert.equal(await form.getByLabel("Message", { exact: true }).inputValue(), "Who is this for?");
  });

  await t.test("390 px: a new email opens its conversation; an Owner in no inbox has nothing to send from", async () => {
    const page = await open(hana, 390);
    await page.goto(inboxUrl);
    await page.getByRole("button", { name: "New email" }).click();
    const dialog = page.getByRole("dialog", { name: "New email" });
    await dialog.getByRole("button", { name: "Send" }).click();
    await dialog.getByText("Enter at least one recipient.").waitFor();
    await dialog.getByText("Enter a subject.").waitFor();
    await snap(page, "new-email-390");
    await dialog.getByLabel("To", { exact: true }).fill("mei.tanaka@harborline.test");
    await dialog.getByLabel("Subject", { exact: true }).fill("Trade fair");
    await dialog.getByLabel("Message", { exact: true }).fill("Shall we meet?");
    await dialog.getByRole("button", { name: "Send" }).click();
    await toast(page, "Email queued");
    const thread = page.getByRole("region", { name: "Trade fair" });
    await thread.getByRole("article").filter({ hasText: "Shall we meet?" }).waitFor();
    assert.ok(await fits(page));
    await snap(page, "reply-390");
    const boss = await open(owner);
    await boss.goto(inboxUrl);
    await boss.getByRole("link", { name: /Liner sizes for January/ }).click();
    await boss.getByRole("form", { name: "Add an internal note" }).waitFor();
    assert.equal(await boss.getByRole("button", { name: "New email" }).count(), 0);
    await boss.getByRole("button", { name: "Reply", exact: true }).click();
    await boss.getByText(/You have no mailbox to send from/).waitFor();
  });

  await t.test("an Owner shares, edits and deletes a template in Settings → Inboxes", async () => {
    const page = await open(owner);
    await page.goto(`${web.origin}/w/${ws.id}/settings/inboxes`);
    await page.getByRole("button", { name: "New template" }).click();
    const dialog = page.getByRole("dialog", { name: "New template" });
    await dialog.getByLabel("Name", { exact: true }).fill("Price list");
    await dialog.getByLabel("Message", { exact: true }).fill("Here is our price list.");
    await dialog.getByLabel("Share with everyone in the workspace").click();
    await dialog.getByRole("button", { name: "Save template" }).click();
    await toast(page, "Template “Price list” saved.");
    const list = page.getByRole("list", { name: "Email templates" });
    await list.getByText("Shared", { exact: true }).waitFor();
    assert.equal(await list.getByText("Liner answer").count(), 0, "Hana's own template is hers");
    const menu = list.getByRole("button", { name: "Actions for Price list" });
    await menu.press("Enter");
    await page.getByRole("menuitem", { name: "Edit…" }).press("Enter");
    const edit = page.getByRole("dialog", { name: "Edit Price list" });
    await admin.query("update message_templates set version = version + 1 where name = 'Price list'");
    await edit.getByLabel("Name", { exact: true }).fill("Prices");
    await edit.getByRole("button", { name: "Save template" }).click();
    await edit.getByRole("alert").waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("alertdialog", { name: "Discard your changes?" }).getByRole("button", { name: "Discard changes" }).click();
    await menu.press("Enter");
    await page.getByRole("menuitem", { name: "Delete…" }).press("Enter");
    await page.getByRole("alertdialog", { name: "Delete Price list?" }).getByRole("button", { name: "Delete template" }).click();
    await toast(page, "Template “Price list” deleted.");
    await page.getByRole("heading", { name: "No templates yet" }).waitFor();
  });

  assert.deepEqual(errors, []);
});
