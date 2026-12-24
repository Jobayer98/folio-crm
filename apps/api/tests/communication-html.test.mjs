import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { cleanHtml, emailDocument } from "../dist/communication/html.js";
import { mailPayload, normalizeMail } from "../dist/communication/mail.js";
import { MailboxSync } from "../dist/communication/sync.js";
import { EventConsumer } from "../dist/platform/public.js";
import { FAKEMAIL_SECRET, fakeMailbox } from "./fake-mailbox.mjs";
import { client, startStack } from "./stack.mjs";
import { startWeb } from "./web-server.mjs";
import { freePort } from "./free-port.mjs";

const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });

const hostile = [
  "<script>window.pwned=1</script><p>a</p>",
  "<ScRiPt src=//evil.test/x.js></sCrIpT>a",
  '<img src=x onerror="window.pwned=1" alt="a">',
  '<p onclick="window.pwned=1" onmouseover=window.pwned=1>a</p>',
  '<a href="javascript:window.pwned=1">a</a>',
  '<a href="JaVa&#x0A;ScRiPt:window.pwned=1">a</a>',
  '<a href="data:text/html,<script>window.pwned=1</script>">a</a>',
  '<a href="//evil.test/x">a</a>',
  '<iframe src="https://evil.test"></iframe><object data="x"></object><embed src="x">a',
  '<form action="https://evil.test"><input name="password"><button>Go</button><textarea>x</textarea></form>a',
  "<style>body{background:url(https://evil.test/open)}</style>a",
  '<p style="background:url(https://evil.test/open);position:fixed;top:0;color:red">a</p>',
  '<p style="width:expression(window.pwned=1);background-image:url(x)">a</p>',
  '<link rel="stylesheet" href="https://evil.test/x.css"><base href="https://evil.test/"><meta http-equiv="refresh" content="0;url=https://evil.test">a',
  "<svg onload=window.pwned=1><script>window.pwned=1</script></svg>a",
  '<math><mtext><table><mglyph><style><!--</style><img title="--&gt;&lt;img src=1 onerror=window.pwned=1&gt;">a',
  '<noscript><p title="</noscript><img src=x onerror=window.pwned=1>">a',
  '<img data-folio-src="javascript:window.pwned=1" alt="a">',
  '<img src="https://track.test/open.gif" srcset="https://track.test/2x.gif 2x" alt="a">',
  '<video poster="https://track.test/p.gif" src="https://track.test/v"></video><audio src="https://track.test/a"></audio>a',
  '<table background="https://track.test/bg.gif"><tr><td background="https://track.test/bg.gif">a</td></tr></table>',
  '<p id="root" class="fixed inset-0" name="x">a</p>',
];

// TC-COM-006 (AC-COM-018), the cleaning itself.
test("TC-COM-006 AC-COM-018 hostile HTML is cleaned", () => {
  const forbidden = /<(script|style|iframe|object|embed|form|input|button|textarea|svg|math|link|base|meta|video|audio|noscript)\b|\son\w+\s*=|javascript:|data:text|url\(|expression|position|\s(?:src|srcset|poster|background|id|class|name)\s*=/i;
  for (const html of hostile) {
    const clean = cleanHtml(html) ?? "";
    assert.ok(!forbidden.test(clean), `${html}\n=> ${clean}`);
  }
  assert.equal(cleanHtml('<img src="https://x.test/a.png" alt="Logo" width="10">'), '<img data-folio-src="https://x.test/a.png" alt="Logo" width="10" />');
  assert.equal(cleanHtml('<img src="https://track.test/1x1.gif"><img src="cid:logo"><p>a</p>'), '<img data-folio-src="https://track.test/1x1.gif" /><p>a</p>');
  assert.equal(cleanHtml('<a href="https://x.test/?a=1&b=2" target="_top" rel="opener">Go</a>'), '<a href="https://x.test/?a=1&amp;b=2" target="_blank" rel="noopener noreferrer nofollow">Go</a>');
  assert.equal(cleanHtml('<p style="color:#333; font-size:14px; padding:0 8px; float:left">a</p>'), '<p style="color:#333;font-size:14px;padding:0 8px">a</p>');
  for (const nothing of ["", "   ", "<script>x</script>", "<!-- x -->"]) assert.equal(cleanHtml(nothing), null);
  assert.equal(cleanHtml("x".repeat(1_048_577)), null, "too large to keep");
  const started = Date.now();
  for (const bomb of ["<div>".repeat(300_000), "<a href='".repeat(200_000), "&".repeat(1_000_000), `<p style="${"color:red;".repeat(100_000)}">a</p>`, "<".repeat(1_000_000)]) cleanHtml(bomb);
  assert.ok(Date.now() - started < 10_000, `hostile HTML stays quick: ${Date.now() - started} ms`);
  const { body, policy } = emailDocument("<p>a</p>", false);
  assert.ok(body.includes("<p>a</p>"));
  assert.match(policy, /default-src 'none'.*img-src 'none'.*sandbox (?!.*allow-scripts)/);
});

test("the ledger's payload keeps HTML when it fits, and drops it before any text", () => {
  const message = (html, text = "Text") => ({ externalId: "1", from: { address: "a@x.test" }, to: [], cc: [], subject: "S", sentAt: new Date().toISOString(), text, html, sent: false });
  const table = JSON.parse(mailPayload(normalizeMail(message(`<table>${"<tr><td>Row</td></tr>".repeat(30_000)}</table>`))));
  assert.ok(table.html, "a large but repetitive layout fits");
  const noise = JSON.parse(mailPayload(normalizeMail(message(`<p>${randomBytes(300_000).toString("hex")}</p>`, "x".repeat(150_000)))));
  assert.deepEqual([noise.html, noise.text.length, noise.truncated], [undefined, 150_000, false]);
  assert.ok(!mailPayload(normalizeMail(message("<script>secret-marker</script><p>a</p>"))).toString().includes("secret-marker"));
});

// TC-COM-006 (AC-COM-018) in the app and in Chromium: what is stored, who may read it, and that nothing runs or loads.
test("TC-COM-006 AC-COM-018 the email frame in Chromium", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_communication_html_test");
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
  const owner = await user("Priya Nair");
  const rep = await user("Daniel Reyes");
  const ws = await workspace("Lantern Bay Supply", [{ user: owner, role: "OWNER" }, { user: rep, role: "REP" }]);
  const W = "/api/v1/workspaces/{workspaceId}";
  const here = (rest) => `/api/v1/workspaces/${ws.id}${rest}`;
  const started = (await call("POST", `${W}/channel-accounts/connect`, { path: here("/channel-accounts/connect"), as: owner, body: { provider: "fakemail", kind: "SHARED" } })).body.data;
  const state = new URL(started.authorizationUrl).searchParams.get("state");
  await fetch(`${base}/api/v1/oauth/fakemail/callback?${new URLSearchParams({ state, code: "sales" })}`, { redirect: "manual", headers: { Cookie: owner.cookie } });
  const [account] = (await call("GET", `${W}/channel-accounts`, { path: here("/channel-accounts"), as: owner })).body.data;
  // The hostile samples come last: some leave a comment or an element open, which swallows what follows.
  const newsletter = `<table width="100%" style="border-collapse:collapse"><tr><td style="padding:16px;background-color:#eef2ff"><h1 style="font-size:20px">Winter catalogue</h1><p>New liners in <a href="https://shop.test/winter">our shop</a>.</p><img src="https://images.test/hero.png" alt="Liners" width="400"></td></tr></table>${hostile.join("")}`;
  fake.box(account.address).push(
    fake.mail({ from: { address: "news@shop.test", name: "Shop News" }, to: [{ address: account.address }], subject: "Winter catalogue", text: "Winter catalogue: new liners.", html: newsletter }),
    fake.mail({ from: { address: "plain@shop.test" }, to: [{ address: account.address }], subject: "Plain" }),
  );
  await app.get(MailboxSync).sync({ workspaceId: ws.id, accountId: account.id });
  for (const row of (await admin.query("select id, workspace_id from outbox_events where type = 'platform.inbound-received'")).rows) {
    await app.get(EventConsumer).consume({ eventId: row.id, handler: "platform.inbound-process", workspaceId: row.workspace_id });
  }
  const stored = async (subject) => (await admin.query("select id, body_html from messages where subject = $1", [subject])).rows[0];
  const rich = await stored("Winter catalogue");
  assert.ok(!/<script|onerror|javascript:|\ssrc=/i.test(rich.body_html));
  const read = (id, as = owner, query = "") => fetch(`${base}${here(`/messages/${id}/body${query}`)}`, { headers: { Cookie: as.cookie } });

  await t.test("only someone who sees the conversation reads it, with a policy that runs nothing", async () => {
    const res = await read(rich.id);
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type"), /^text\/html/);
    const policy = res.headers.get("content-security-policy");
    for (const part of ["default-src 'none'", "img-src 'none'", "form-action 'none'", "frame-ancestors 'self'"]) assert.ok(policy.includes(part), part);
    assert.ok(!policy.includes("allow-scripts"));
    assert.ok(!(await res.text()).includes(' src="'));
    const shown = await read(rich.id, owner, "?images=show");
    assert.ok(shown.headers.get("content-security-policy").includes("img-src https:"));
    assert.ok((await shown.text()).includes('src="https://images.test/hero.png"'));
    assert.equal((await read(rich.id, rep)).status, 404, "outside the inbox");
    assert.equal((await read((await stored("Plain")).id)).status, 404, "an email without HTML");
    assert.equal((await read(randomUUID())).status, 404);
    assert.equal((await read(rich.id, owner, "?images=1")).status, 400);
  });

  await t.test("the thread shows the layout; images load only when asked; nothing runs", async () => {
    const web = await startWeb(new URL(base).port);
    cleanup.push(() => web.close());
    process.env.WEB_ORIGIN = web.origin;
    const browser = await chromium.launch();
    cleanup.push(() => browser.close());
    const open = async (width) => {
      const context = await browser.newContext({ viewport: { width, height: 900 }, locale: "en-GB", reducedMotion: "reduce" });
      await context.addCookies([{ name: "folio_access", value: owner.cookie.split("=")[1], url: web.origin, httpOnly: true, sameSite: "Lax" }]);
      const outside = [];
      await context.route((url) => url.origin !== web.origin, (route) => {
        outside.push(route.request().url());
        return route.fulfill({ status: 200, contentType: "image/png", body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64") });
      });
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(`${web.origin}/w/${ws.id}/inbox?view=open`);
      await page.getByRole("link", { name: /Winter catalogue/ }).click();
      return { page, outside, errors, email: page.frameLocator('iframe[title="Email from Shop News"]') };
    };
    const snap = (page, name) => (shots ? page.screenshot({ path: join(shots, `${name}.png`), fullPage: true }) : null);
    const { page, outside, errors, email } = await open(1440);
    await email.getByRole("heading", { name: "Winter catalogue" }).waitFor();
    await page.getByText("Images are hidden to protect your privacy.").waitFor();
    assert.deepEqual(outside, [], "nothing outside Folio was asked for");
    const height = await page.locator("iframe").evaluate((node) => [node.clientHeight, node.contentDocument.documentElement.scrollHeight]);
    assert.ok(height[0] >= height[1] && height[0] > 100, `the frame fits its content: ${height}`);
    await snap(page, "email-html-1440");
    await page.getByRole("button", { name: "Show images" }).press("Enter");
    await email.locator('img[src="https://images.test/hero.png"]').waitFor();
    await page.waitForFunction(() => document.querySelector("iframe").contentDocument?.querySelector('img[alt="Liners"]')?.complete);
    assert.ok(outside.includes("https://images.test/hero.png"));
    assert.ok(!outside.some((url) => url.startsWith("https://evil.test")), "images were allowed, nothing else");
    assert.equal(await page.getByRole("button", { name: "Show images" }).count(), 0);
    assert.deepEqual(await page.evaluate(() => [window.pwned, document.querySelector("iframe").contentWindow.pwned]), [undefined, undefined]);
    const [popup] = await Promise.all([page.waitForEvent("popup"), email.getByRole("link", { name: "our shop" }).click()]);
    assert.equal(await popup.evaluate(() => window.opener), null);
    assert.deepEqual(errors, []);
    const phone = await open(390);
    await phone.email.getByRole("heading", { name: "Winter catalogue" }).waitFor();
    assert.ok(await phone.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await snap(phone.page, "email-html-390");
    // A layout that cannot be loaded falls back to the text.
    await phone.page.route("**/messages/*/body", (route) => route.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
    await phone.page.reload();
    await phone.page.getByText("The email's own layout could not be loaded. This is its text.").waitFor();
    await phone.page.getByRole("article").getByText("Winter catalogue: new liners.").waitFor();
  });
});
