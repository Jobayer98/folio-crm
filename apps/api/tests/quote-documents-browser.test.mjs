import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { Sending } from "../dist/communication/sending.js";
import { FileSettling } from "../dist/files/settling.js";
import { QuotePdfs } from "../dist/sales-operations/quote-pdfs.js";
import { FAKEMAIL_SECRET, fakeMailbox } from "./fake-mailbox.mjs";
import { fakeScanner } from "./file-samples.mjs";
import { client, startStack } from "./stack.mjs";
import { startWeb } from "./web-server.mjs";
import { freePort } from "./free-port.mjs";

const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const day = (offset = 0) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

// TC-SOP-006 (sharing part) AC-SOP-008 to 010, 015 and 016: a sent quote's PDF, an email that carries it, its links and
// the customer's page, in every state, by role, with the keyboard, at 1440 and 390 px. The test runs the jobs itself.
test("TC-SOP-006 quote PDFs, links and the shared page in Chromium", async (t) => {
  const blobDir = mkdtempSync(join(tmpdir(), "folio-quote-pdfs-ui-"));
  const scanner = await fakeScanner();
  const settings = { BLOB_DIR: blobDir, CLAMAV_HOST: "127.0.0.1", CLAMAV_PORT: String(scanner.port), FILE_MAX_MIB: "2", FILE_WORKSPACE_MIB: "20", TRUSTED_PROXIES: "127.0.0.1" };
  Object.assign(process.env, settings, { SECRET_KEYS: `1:${randomBytes(32).toString("base64")}`, SECRET_KEY_CURRENT: "1", FAKEMAIL_APP_ID: "fake-app", FAKEMAIL_WEBHOOK_SECRET: FAKEMAIL_SECRET });
  const { admin, user, workspace, redisCommand, cleanup } = await startStack(t, "folio_quote_documents_ui_test");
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
  const [owner, hana, theo] = [await user("Priya Nair"), await user("Hana Kobayashi"), await user("Theo Laurent")];
  const ws = await workspace("Lantern Bay Supply", [{ user: owner, role: "OWNER" }, { user: hana, role: "REP" }, { user: theo, role: "REP" }]);
  await admin.query("update workspaces set currency = 'USD' where id = $1", [ws.id]);
  const send = async (method, path, as, body, status = 201) => {
    const res = await call(method, path, { path: `/api/v1/workspaces/${ws.id}${path}`, as, body, headers: { "Idempotency-Key": randomUUID() }, contract: false });
    assert.equal(res.status, status, JSON.stringify(res.body));
    return res.body?.data;
  };
  const started = await send("POST", "/channel-accounts/connect", hana, { provider: "fakemail", kind: "PERSONAL" }, 200);
  await fetch(`${base}/api/v1/oauth/fakemail/callback?${new URLSearchParams({ state: new URL(started.authorizationUrl).searchParams.get("state"), code: "hana" })}`, { redirect: "manual", headers: { Cookie: hana.cookie } });
  const pipeline = await send("POST", "/pipelines", owner, { name: "Sales", stages: [{ name: "Proposal", category: "OPEN", probability: 50 }, { name: "Won", category: "WON", probability: 100 }, { name: "Lost", category: "LOST", probability: 0 }] });
  const atlas = await send("POST", "/companies", hana, { name: "Atlas Freight Partners" });
  const kwame = await send("POST", "/contacts", hana, { firstName: "Kwame", lastName: "Mensah", email: "kwame@atlas.example", companyId: atlas.id });
  const deal = await send("POST", "/deals", hana, { title: "Cold-chain packaging pilot", amount: "42750", companyId: atlas.id, pipelineId: pipeline.id, stageId: pipeline.stages[0].id, contacts: [{ contactId: kwame.id, isPrimary: true }] });
  const liner = await send("POST", "/products", owner, { sku: "CCL-40", name: "Cold-chain liner 40 cm, pre-folded", description: "Keeps 48 hours below 8 °C.", unit: "liner", unitPrice: "6.40" });
  const make = () =>
    send("POST", `/deals/${deal.id}/quotes`, hana, {
      contactId: kwame.id, note: "Delivery to one site in New Jersey included.\nPayment within 30 days.",
      lines: [{ productId: liner.id, quantity: "2000", discountPercent: "5" }, { name: "On-site packing trial, 1 day", quantity: "1", unitPrice: "1200", unit: "day" }],
    });
  const quote = await make();
  const waiting = await make();
  await send("POST", `/quotes/${waiting.id}/send`, hana, { expectedVersion: waiting.rowVersion }, 200);
  const pdf = (id) => app.get(QuotePdfs).make({ workspaceId: ws.id, id });

  const web = await startWeb(new URL(base).port);
  cleanup.push(() => web.close());
  process.env.WEB_ORIGIN = web.origin;
  const browser = await chromium.launch();
  cleanup.push(() => browser.close());
  const errors = [];
  /** `who` is null for a customer: a browser without any session. */
  const open = async (who, width = 1440) => {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: "en-US", reducedMotion: "reduce", acceptDownloads: true });
    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: web.origin });
    if (who) await context.addCookies([{ name: "folio_access", value: who.cookie.split("=")[1], url: web.origin, httpOnly: true, sameSite: "Lax" }]);
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => message.type() === "error" && /Content Security Policy|hydrat/i.test(message.text()) && errors.push(message.text()));
    return page;
  };
  t.beforeEach(() => redisCommand("FLUSHALL"));
  const page = await open(hana);
  const snap = async (name, on = page) => {
    if (shots) await on.screenshot({ path: join(shots, `quote-share-${name}.png`), fullPage: true });
  };
  const home = `${web.origin}/w/${ws.id}`;
  const sharing = page.getByRole("region", { name: "PDF and links" });
  const dialog = page.getByRole("dialog");
  const linkList = sharing.getByRole("list", { name: "Links that work" });
  const focused = (locator) => locator.evaluate((node) => node === document.activeElement);
  const fits = async (on, label) => assert.ok(await on.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${label} fits`);
  const failing = (code, status) => (route) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify({ error: { code, message: "x", requestId: "req-share" } }) });
  let address;

  await t.test("AC-SOP-008 marked as sent, the PDF appears by itself and downloads", async () => {
    await page.goto(`${home}/quotes/${quote.id}`);
    await page.getByRole("button", { name: "Mark as sent…" }).waitFor();
    assert.equal(await sharing.count(), 0, "a draft has nothing to share");
    await page.getByRole("button", { name: "Mark as sent…" }).click();
    await dialog.getByText("download its PDF, email it or share a link").waitFor();
    await dialog.getByRole("button", { name: "Mark as sent" }).click();
    await sharing.getByText("The PDF is being made.").waitFor();
    assert.equal(await sharing.getByRole("button", { name: "Email…" }).count(), 0, "nothing to attach yet");
    await dialog.waitFor({ state: "detached" });
    await snap("preparing-1440");
    await pdf(quote.id);
    const link = sharing.getByRole("link", { name: "Download PDF" });
    await link.waitFor();
    await sharing.getByText(`Quote ${quote.number} v1.pdf`).waitFor();
    const [download] = await Promise.all([page.waitForEvent("download"), link.click()]);
    assert.equal(download.suggestedFilename(), `Quote ${quote.number} v1.pdf`);
    assert.equal(readFileSync(await download.path()).subarray(0, 5).toString(), "%PDF-");
  });

  await t.test("AC-SOP-009 a link is made with the keyboard, copied once and listed", async () => {
    await sharing.getByText("Not opened yet").waitFor({ state: "detached" });
    const share = sharing.getByRole("button", { name: "Share link…" });
    await share.focus();
    await page.keyboard.press("Enter");
    const until = dialog.getByLabel("Works until");
    assert.equal(await until.inputValue(), day(60), "as long as it may");
    await snap("dialog-1440");
    for (const [value, message] of [[day(-1), "Choose today or a later day."], [day(61), /or an earlier day\./], ["", "Choose the last day this link works."], ["soon", /YYYY-MM-DD/]]) {
      await until.fill(value);
      await until.press("Enter");
      await dialog.getByText(message).waitFor();
      assert.ok(await focused(until));
    }
    await snap("dialog-error-1440");
    await until.fill(day(20));
    await page.route("**/quotes/*/links", failing("LINK_LIMIT", 409));
    await until.press("Enter");
    await dialog.getByText("This quote has as many links as it can have.").waitFor();
    await page.unroute("**/quotes/*/links");
    await until.press("Enter");
    const field = dialog.getByRole("textbox", { name: "Link" });
    await field.waitFor();
    await page.waitForFunction(() => document.activeElement?.id === "quote-link");
    address = await field.inputValue();
    assert.match(address, new RegExp(`^${web.origin}/q/[A-Za-z0-9_-]{43}$`));
    await dialog.getByRole("button", { name: "Copy link" }).click();
    await dialog.getByRole("button", { name: "Link copied" }).waitFor();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), address);
    await snap("created-1440");
    await dialog.getByRole("button", { name: "Done" }).click();
    await dialog.waitFor({ state: "detached" });
    assert.ok(await focused(share), "focus comes back");
    await linkList.getByText("Not opened yet").waitFor();
    assert.equal(await page.getByText(address.slice(-43)).count(), 0, "the address is not shown again");
  });

  await t.test("AC-SOP-010 AC-SOP-016 the customer's page, without a session", async () => {
    const customer = await open(null);
    const answer = await customer.goto(address);
    const headers = answer.headers();
    assert.match(headers["cache-control"], /no-store/);
    assert.deepEqual([headers["x-robots-tag"], headers["referrer-policy"], headers["set-cookie"]], ["noindex, nofollow", "no-referrer", undefined]);
    assert.match(headers["content-security-policy"], /frame-ancestors 'none'/);
    await customer.getByRole("heading", { level: 1, name: `Quote ${quote.number}` }).waitFor();
    assert.match(await customer.title(), new RegExp(`Quote ${quote.number} · Lantern Bay Supply`));
    assert.equal(await customer.locator('meta[name="robots"]').getAttribute("content"), "noindex, nofollow");
    for (const text of ["Lantern Bay Supply", "Atlas Freight Partners", "2,000 liner", "$12,160.00", "Total $13,360.00", "Payment within 30 days."]) await customer.getByText(text).first().waitFor();
    const html = await customer.content();
    for (const secret of [ws.id, quote.id, deal.id, "packaging pilot", "42750", "Hana", "kwame@"]) assert.ok(!html.includes(secret), secret);
    await snap("page-1440", customer);
    const [download] = await Promise.all([customer.waitForEvent("download"), customer.getByRole("link", { name: "Download PDF" }).click()]);
    assert.equal(download.suggestedFilename(), `Quote ${quote.number} v1.pdf`);
    assert.deepEqual(await customer.context().cookies(), []);
    await customer.keyboard.press("Tab");
    await customer.context().close();
    await page.reload();
    await linkList.getByText(/^Opened once, last /).waitFor();

    const phone = await open(null, 390);
    await phone.goto(address);
    await phone.getByRole("list", { name: "Lines" }).getByRole("listitem").first().waitFor();
    await fits(phone, "shared page");
    await snap("page-390", phone);
    await admin.query("alter table quotes disable trigger quotes_guard");
    await admin.query("update quotes set valid_until = $2 where id = $1", [quote.id, day(-1)]);
    await phone.reload();
    await phone.getByText("This quote has expired. Ask Lantern Bay Supply").waitFor();
    await snap("page-expired-390", phone);
    await admin.query("update quotes set valid_until = $2 where id = $1", [quote.id, day(30)]);
    await admin.query("alter table quotes enable trigger quotes_guard");
    await phone.context().close();
  });

  await t.test("one visitor at their limit does not close the page to the others", async () => {
    const shown = async (visitor) => {
      const html = await (await fetch(address, { headers: { "X-Forwarded-For": visitor } })).text();
      return html.includes("can&#x27;t be shown right now") ? "limited" : html.includes(quote.number) ? "shown" : "neither";
    };
    await redisCommand("SET", `public:sales-operations.shared-quote:address:${createHash("sha256").update("203.0.113.5").digest("hex")}`, "600", "EX", "60");
    assert.equal(await shown("203.0.113.5"), "limited");
    assert.equal(await shown("203.0.113.6"), "shown");
    // A visitor cannot name another address: the proxy in front adds the real one last.
    assert.equal(await shown("203.0.113.6, 203.0.113.5"), "limited");
  });

  await t.test("an email carries the PDF to the quote's contact", async () => {
    const copy = "**/email-attachments/from-file";
    await page.route(copy, failing("UNAVAILABLE", 503));
    await sharing.getByRole("button", { name: "Email…" }).click();
    const form = dialog.getByRole("form", { name: "New email" });
    assert.equal(await form.getByLabel("To", { exact: true }).inputValue(), "kwame@atlas.example");
    assert.equal(await form.getByLabel("Subject").inputValue(), `Quote ${quote.number}`);
    await form.getByText(/v1\.pdf was not attached\./).waitFor();
    await snap("email-failed-1440");
    await form.getByLabel("Message").fill("Here is our quote.");
    await form.getByRole("button", { name: "Send" }).click();
    await form.getByText("Try it again or go on without it.").waitFor();
    await page.unroute(copy);
    await form.getByRole("button", { name: "Try again" }).click();
    const attached = form.getByRole("list", { name: "Attached files" }).getByRole("listitem");
    await attached.filter({ hasText: `Quote ${quote.number} v1.pdf` }).waitFor();
    for (const file of (await admin.query("select id, workspace_id from files where scan_status = 'PENDING'")).rows) await app.get(FileSettling).scan({ workspaceId: file.workspace_id, id: file.id });
    await attached.getByText("Checking").waitFor({ state: "detached" });
    await snap("email-1440");
    await form.getByRole("button", { name: "Send" }).click();
    await page.getByText("Email queued.").waitFor();
    const { rows: [message] } = await admin.query("select id from messages where status = 'QUEUED' order by created_at desc limit 1");
    await app.get(Sending).send({ workspaceId: ws.id, messageId: message.id });
    const { mail } = fake.outbound.calls.at(-1);
    assert.deepEqual(mail.attachments.map((file) => file.name), [`Quote ${quote.number} v1.pdf`]);
  });

  await t.test("the picker of any email offers the quotes of its record", async () => {
    await page.goto(`${home}/contacts/${kwame.id}`);
    await page.getByRole("tab", { name: "Emails" }).click();
    await page.getByRole("button", { name: "New email" }).click();
    const form = dialog.getByRole("form", { name: "New email" });
    const documents = "**/quote-documents?*";
    await page.route(documents, failing("UNAVAILABLE", 503));
    await form.getByRole("button", { name: "From Folio" }).click();
    const picker = page.getByRole("dialog", { name: "Attach files from Folio" });
    const quotes = picker.getByRole("region", { name: "Quotes" });
    await quotes.getByText("Reference: req-share").waitFor();
    await page.unroute(documents);
    await quotes.getByRole("button", { name: "Try again" }).click();
    await quotes.getByText("Cold-chain packaging pilot, PDF").waitFor();
    assert.equal(await quotes.getByRole("listitem").count(), 1, "the quote whose PDF is not there yet is not offered");
    await snap("picker-1440");
    await quotes.getByRole("checkbox").click();
    await picker.getByRole("button", { name: "Attach file" }).click();
    await form.getByRole("list", { name: "Attached files" }).getByText(`Quote ${quote.number} v1.pdf`).waitFor();
  });

  await t.test("a PDF that can't be made yet, and links up to the limit; a stopped link opens nothing", async () => {
    await admin.query("update quotes set pdf_attempts = 1 where id = $1", [waiting.id]);
    await page.goto(`${home}/quotes/${waiting.id}`);
    await sharing.getByText("The PDF could not be made yet. Folio keeps trying.").waitFor();
    await snap("delayed-1440");
    const share = sharing.getByRole("button", { name: "Share link…" });
    let last;
    for (let index = 0; index < 5; index += 1) {
      await share.click();
      await dialog.getByLabel("Works until").fill(day(10 + index));
      await dialog.getByRole("button", { name: "Create link" }).click();
      last = await dialog.getByRole("textbox", { name: "Link" }).inputValue();
      await dialog.getByRole("button", { name: "Done" }).click();
      await dialog.waitFor({ state: "detached" });
      await linkList.getByRole("listitem").nth(index).waitFor();
    }
    assert.ok(await share.isDisabled());
    await sharing.getByText("A quote can have 5 working links.").waitFor();
    await snap("limit-1440");
    const customer = await open(null, 390);
    await customer.goto(last);
    await customer.getByText("The PDF of this quote is not ready yet.").waitFor();
    assert.equal(await customer.getByRole("link", { name: "Download PDF" }).count(), 0);

    await linkList.getByRole("button", { name: /^Stop the link/ }).first().click();
    const confirm = page.getByRole("alertdialog", { name: "Stop this link?" });
    await page.keyboard.press("Escape");
    await confirm.waitFor({ state: "detached" });
    await linkList.getByRole("button", { name: /^Stop the link/ }).first().click();
    await page.route("**/links/*", failing("UNAVAILABLE", 503));
    await confirm.getByRole("button", { name: "Stop link" }).click();
    await confirm.getByText("Reference: req-share").waitFor();
    await page.unroute("**/links/*");
    await confirm.getByRole("button", { name: "Stop link" }).click();
    await page.getByText("Link stopped.").waitFor();
    assert.ok(await focused(sharing.getByRole("heading", { name: "PDF and links" })), "focus stays in the section");
    await page.waitForFunction(() => document.querySelectorAll('[aria-label="Links that work"] > li').length === 4);
    assert.equal((await customer.reload()).status(), 404);
    await customer.getByRole("heading", { name: "Quote not found" }).waitFor();
    await fits(customer, "not found");
    await snap("not-found-390", customer);
    for (const wrong of ["x", "a".repeat(43)]) assert.equal((await customer.goto(`${web.origin}/q/${wrong}`)).status(), 404, wrong);
    await customer.context().close();
  });

  await t.test("a declined quote is not emailed; a reader downloads, and is refused a link", async () => {
    await admin.query("insert into record_shares (workspace_id, entity, record_id, grantee_membership_id, access, created_by_membership_id) values ($1, 'DEAL', $2, $3, 'READ', $4)", [ws.id, deal.id, ws.memberships[2], ws.memberships[0]]);
    const reader = await open(theo);
    await reader.goto(`${home}/quotes/${quote.id}`);
    const seen = reader.getByRole("region", { name: "PDF and links" });
    await seen.getByRole("link", { name: "Download PDF" }).waitFor();
    await snap("reader-1440", reader);
    await seen.getByRole("button", { name: "Share link…" }).click();
    await reader.getByRole("dialog").getByRole("button", { name: "Create link" }).click();
    await reader.getByRole("dialog").getByRole("alert").waitFor();
    assert.equal(await reader.getByRole("textbox", { name: "Link" }).count(), 0);
    await reader.context().close();
    await page.goto(`${home}/quotes/${quote.id}`);
    await page.getByRole("button", { name: "Record answer…" }).click();
    await dialog.getByRole("radio", { name: "Declined" }).click();
    await dialog.getByRole("button", { name: "Record answer" }).click();
    await page.getByText(/^Declined on/).waitFor();
    await dialog.waitFor({ state: "detached" });
    await sharing.getByRole("button", { name: "Share link…" }).waitFor();
    assert.equal(await sharing.getByRole("button", { name: "Email…" }).count(), 0);
    const audit = await open(owner);
    await audit.goto(`${home}/settings/audit`);
    await audit.getByText("Stopped a link to a quote").first().waitFor();
    await audit.getByText("Shared a quote with a link").first().waitFor();
    await audit.context().close();
  });

  await t.test("AC-SOP-015 the section and its dialog on a phone", async () => {
    const phone = await open(hana, 390);
    await phone.goto(`${home}/quotes/${waiting.id}`);
    await phone.getByRole("list", { name: "Links that work" }).getByRole("listitem").first().waitFor();
    await fits(phone, "quote");
    await snap("section-390", phone);
    await phone.getByRole("button", { name: "Share link…" }).click();
    await phone.getByRole("dialog").getByRole("button", { name: "Create link" }).click();
    await phone.getByRole("dialog").getByRole("textbox", { name: "Link" }).waitFor();
    await fits(phone, "dialog");
    await snap("created-390", phone);
    await phone.context().close();
  });

  assert.deepEqual(errors, [], "no page errors");
});
