import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { startWorker } from "../dist/worker.js";
import { freePort } from "./free-port.mjs";
import { client, startStack } from "./stack.mjs";
import { hasFocus, settled } from "./ui-ready.mjs";
import { startWeb } from "./web-server.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const demoCommand = fileURLToPath(new URL("../dist/tenancy/demo-visitor-command.js", import.meta.url));
const PASSWORD = "correct horse battery";
const LONGEST = "W".repeat(40);

// TC-OPS-018 in Chromium: what people of the CRM see of the platform's settings. Who may set them is tested in
// operator-settings and operator-settings-browser.
test("TC-OPS-018 the CRM follows the platform settings", async (t) => {
  Object.assign(process.env, { WORKER_HEALTH_PORT: "0", TRUSTED_PROXIES: "127.0.0.1", DEMO_VISITOR_EMAIL: "visitor@demo.example.test", SECRET_KEYS: `1:${randomBytes(32).toString("base64")}`, SECRET_KEY_CURRENT: "1" });
  const { admin, user, workspace, mail, cleanup } = await startStack(t, "folio_platform_settings_ui_test", { mail: true });
  const sam = await user("Sam Lee");
  const ws = await workspace("Fernhill & Wren", [{ user: sam, role: "OWNER" }]);
  await promisify(execFile)(process.execPath, [demoCommand], { env: { ...process.env, DEMO_EMAIL: sam.email } });
  const second = await workspace("Northwind Studio", [{ user: sam, role: "OWNER" }]);
  const nora = await user("Nora Newcomer");
  const rita = await user("Rita Reset");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const worker = await startWorker({ relayIntervalMs: 50, retryBaseMs: 200 });
  cleanup.push(() => worker.close());
  const base = await app.getUrl();
  const call = await client(base);
  const invite = async (email) => {
    const sent = await call("POST", "/api/v1/workspaces/{workspaceId}/invitations", { path: `/api/v1/workspaces/${second.id}/invitations`, as: sam, body: { email, role: "REP" } });
    assert.equal(sent.status, 201, JSON.stringify(sent.body));
    return mail.latestToken(email);
  };
  // Made before the browser's origin applies to the API.
  const invited = { INVITATION: await invite("ivy@blocked.example"), CLOSED: await invite("carl@blocked.example") };
  const web = await startWeb(new URL(base).port);
  cleanup.push(() => web.close());
  process.env.WEB_ORIGIN = web.origin;

  const chrome = await chromium.launch();
  cleanup.push(() => chrome.close());
  const problems = [];
  let visitors = 0;
  async function open(who, width = 1440) {
    visitors += 1;
    const context = await chrome.newContext({ viewport: { width, height: 900 }, reducedMotion: "reduce", locale: "en-GB", extraHTTPHeaders: { "X-Forwarded-For": `198.51.100.${visitors}` } });
    context.setDefaultTimeout(15_000);
    if (who) await context.addCookies([{ name: "folio_access", value: who.cookie.split("=")[1], url: web.origin, httpOnly: true, sameSite: "Lax" }]);
    const page = await context.newPage();
    page.on("pageerror", (error) => problems.push(error.message));
    page.on("console", (message) => /Content Security Policy|hydrat/i.test(message.text()) && problems.push(message.text()));
    return page;
  }
  const set = (section, values) =>
    admin.query("insert into platform_settings (section, values, version) values ($1, $2, 1) on conflict (section) do update set values = excluded.values, version = platform_settings.version + 1", [section, JSON.stringify(values)]);
  const button = (page, name) => page.getByRole("button", { name, exact: true });
  const quiet = (page) => page.waitForFunction(() => !document.querySelector("[aria-busy=true]"));
  async function everyWidth(page, name) {
    for (const width of [390, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await settled(page.locator("main").first());
      if (shots && width !== 768) await page.screenshot({ path: join(shots, `${name}-${width}.png`), fullPage: true });
      const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert.ok(over <= 0, `${name} is ${over}px too wide at ${width}`);
    }
  }
  const heading = (page, name) => page.getByRole("heading", { level: 1, name }).waitFor();
  /** Goes there with the Tab key alone. */
  async function tabTo(page, target) {
    for (let presses = 0; presses < 40; presses += 1) {
      await page.keyboard.press("Tab");
      if (await target.evaluate((node) => node === document.activeElement)) return;
    }
    assert.fail("The Tab key never gets there");
  }
  const letter = async (to) => {
    for (const end = Date.now() + 15_000; Date.now() < end; ) {
      const [found] = await mail.messages(to);
      if (found) return found;
    }
    assert.fail(`No email reached ${to}`);
  };

  await t.test("without settings the pages are as they always were", async () => {
    const page = await open();
    await page.goto(`${web.origin}/login`);
    await page.getByRole("link", { name: "Create an account" }).waitFor();
    assert.equal(await page.title(), "Sign in · Folio CRM");
    assert.equal(await page.locator("html").getAttribute("style"), null);
    assert.match(await page.locator(".auth-mark-tile").first().locator("..").textContent(), /Folio CRM/);
    await page.context().close();
  });

  await t.test("AC-OPS-101 registering by keyboard with a blocked domain: told at the field, and another address works", async () => {
    await set("registration", { mode: "OPEN", blockedDomains: ["blocked.example"] });
    await set("branding", { productName: "Northwind", accentColor: "#1a7f37", poweredBy: false, emailFooter: "Northwind Ltd\n12 <b>Harbor</b> Street" });
    await set("general", { platformName: "Northwind CRM", statusPageUrl: "https://status.example.test" });
    await set("email", { senderName: "Northwind Mail", senderAddress: "mail@northwind.example", replyTo: "help@northwind.example" });
    const page = await open();
    await page.goto(`${web.origin}/register`);
    const email = page.getByLabel("Work email", { exact: true });
    await tabTo(page, page.getByLabel("Full name", { exact: true }));
    await page.keyboard.type("Bea Blocked");
    await tabTo(page, email);
    await page.keyboard.type("Bea@Mail.BLOCKED.example");
    await tabTo(page, page.locator("#password"));
    await page.keyboard.type(PASSWORD);
    await page.keyboard.press("Enter");
    await page.getByText("You can't register with an address at this domain. Use another one.").waitFor();
    assert.ok(await hasFocus(email), "the refused field gets the focus");
    assert.equal(await email.getAttribute("aria-invalid"), "true");
    assert.deepEqual([await page.getByLabel("Full name", { exact: true }).inputValue(), await page.locator("#password").inputValue()], ["Bea Blocked", PASSWORD]);
    await everyWidth(page, "crm-blocked-domain");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.keyboard.press("Control+a");
    await page.keyboard.type("bea@allowed.example");
    await page.keyboard.press("Enter");
    await heading(page, "Check your email");
    await everyWidth(page, "crm-registered");
    await page.context().close();
    const sent = await letter("bea@allowed.example");
    assert.deepEqual([sent.From, sent.ReplyTo[0].Address], [{ Name: "Northwind Mail", Address: "mail@northwind.example" }, "help@northwind.example"]);
    assert.ok(sent.Text.trimEnd().endsWith("Northwind Ltd\n12 <b>Harbor</b> Street".replaceAll("\n", sent.Text.includes("\r\n") ? "\r\n" : "\n")), sent.Text);
    assert.match(sent.HTML, /Northwind Ltd<br>12 &lt;b&gt;Harbor&lt;\/b&gt; Street/);
    assert.match(sent.HTML, /#1a7f37/);
    const view = await open();
    await view.setContent(sent.HTML);
    for (const width of shots ? [390, 1440] : []) {
      await view.setViewportSize({ width, height: 700 });
      await view.screenshot({ path: join(shots, `crm-email-${width}.png`) });
    }
    await view.context().close();
  });

  await t.test("the platform's name, color and logo reach the public pages and the workspace, also the longest ones", async () => {
    const page = await open();
    const color = (locator) => locator.evaluate((node) => getComputedStyle(node).backgroundColor);
    await page.goto(`${web.origin}/login`);
    assert.equal(await page.title(), "Sign in · Northwind CRM");
    assert.equal(await color(button(page, "Sign in")), "rgb(26, 127, 55)");
    await everyWidth(page, "crm-branded-login");
    // The card of the sign-in carries the logo on a narrow screen only.
    await page.setViewportSize({ width: 390, height: 900 });
    await page.getByText("Northwind", { exact: true }).waitFor();
    await page.goto(`${web.origin}/forgot-password`);
    assert.equal(await page.title(), "Forgot password · Northwind CRM");
    await everyWidth(page, "crm-branded-forgot");
    await page.context().close();

    const inside = await open(sam);
    await inside.goto(`${web.origin}/w/${second.id}`);
    await inside.getByRole("heading", { level: 1 }).waitFor();
    await quiet(inside);
    assert.match(await inside.title(), / · Northwind CRM$/);
    await everyWidth(inside, "crm-branded-workspace");
    await button(inside, "Help").focus();
    await inside.keyboard.press("Enter");
    const status = inside.getByRole("menuitem", { name: /System status/ });
    await status.waitFor();
    assert.deepEqual([await status.getAttribute("href"), await status.getAttribute("rel")], ["https://status.example.test", "noreferrer"]);
    await inside.keyboard.press("Escape");
    assert.ok(await hasFocus(button(inside, "Help")));

    await set("branding", { productName: LONGEST, accentColor: null, poweredBy: true });
    await set("general", { platformName: "W".repeat(60) });
    await inside.reload();
    await inside.getByRole("heading", { level: 1 }).waitFor();
    await quiet(inside);
    await everyWidth(inside, "crm-long-name-workspace");
    await inside.setViewportSize({ width: 1440, height: 900 });
    await button(inside, "Help").click();
    await inside.getByRole("menuitem").first().waitFor();
    assert.equal(await inside.getByRole("menuitem", { name: /System status/ }).count(), 0);
    await inside.context().close();
    const out = await open();
    for (const path of ["login", "register", "verify"]) {
      await out.goto(`${web.origin}/${path}`);
      await out.getByRole("heading", { level: 1 }).waitFor();
      await everyWidth(out, `crm-long-name-${path}`);
    }
    await out.context().close();
  });

  await t.test("a page for the customers of a business carries the logo only while the platform says so", async () => {
    const page = await open();
    for (const [poweredBy, logos] of [[true, 1], [false, 0]]) {
      await set("branding", { productName: "Northwind", poweredBy });
      await page.goto(`${web.origin}/book/manage/${"x".repeat(43)}`);
      await page.getByRole("heading", { level: 1 }).waitFor();
      assert.equal(await page.locator(".auth-mark-tile").count(), logos);
      await everyWidth(page, `crm-public-${poweredBy ? "logo" : "no-logo"}`);
    }
    await page.context().close();
  });

  await t.test("AC-OPS-099 a longer password is asked for at once, also on a page that was open before", async () => {
    await set("branding", {});
    await set("general", {});
    const page = await open();
    await page.goto(`${web.origin}/register`);
    await page.getByText("Use 12 to 128 characters.").waitFor();
    await set("security", { userPasswordLength: 20 });
    await page.getByLabel("Full name", { exact: true }).fill("Lou Long");
    await page.getByLabel("Work email", { exact: true }).fill("lou@allowed.example");
    await page.locator("#password").fill("fifteen letters");
    await button(page, "Create account").click();
    await page.locator("#password-error").filter({ hasText: "Use 20 to 128 characters." }).waitFor();
    assert.ok(await hasFocus(page.locator("#password")));
    await everyWidth(page, "crm-longer-password");
    await page.reload();
    await page.locator("#password-hint").filter({ hasText: "Use 20 to 128 characters." }).waitFor();
    await page.locator("#password").fill("x".repeat(19));
    assert.equal(await page.locator(".password-rule--met").count(), 0);
    await page.locator("#password").fill("x".repeat(20));
    await page.locator(".password-rule--met").waitFor();
    await page.context().close();
    await set("security", {});
  });

  await t.test("AC-OPS-099 a new password and an account by invitation follow the longer length too: the refused field gets the focus", async () => {
    const reset = async () => {
      const before = (await mail.messages(rita.email)).length;
      const page = await open();
      await page.goto(`${web.origin}/forgot-password`);
      await page.getByLabel("Email", { exact: true }).fill(rita.email);
      await button(page, "Send reset link").click();
      for (const end = Date.now() + 15_000; Date.now() < end; ) {
        const found = await mail.messages(rita.email);
        const token = found.length > before && /reset-password#token=([\w-]{43})/.exec(found[0].Text)?.[1];
        if (token) return [page, token];
      }
      return assert.fail("No email with a reset link");
    };
    const [page, token] = await reset();
    await page.goto(`${web.origin}/reset-password#token=${token}`);
    const password = page.locator("#password");
    await password.fill("fifteen letters");
    await page.locator("#confirmation").fill("fifteen letters");
    const guest = await open();
    await guest.goto(`${web.origin}/invitations/accept#token=${invited.INVITATION}`);
    await guest.getByLabel("Full name", { exact: true }).fill("Ivy Invited");
    await guest.locator("#password").fill("fifteen letters");
    await set("security", { userPasswordLength: 20 });
    await page.keyboard.press("Enter");
    await page.locator("#password-error").filter({ hasText: "Use 20 to 128 characters." }).waitFor();
    assert.ok(await hasFocus(password));
    await everyWidth(page, "crm-longer-reset");
    await guest.locator("#password").press("Enter");
    await guest.locator("#password-error").filter({ hasText: "Use 20 to 128 characters." }).waitFor();
    assert.ok(await hasFocus(guest.locator("#password")));
    await everyWidth(guest, "crm-longer-invited");
    await guest.context().close();
    await password.fill("a much longer password");
    await page.locator("#confirmation").fill("a much longer password");
    await page.keyboard.press("Enter");
    await page.getByRole("heading", { level: 1, name: "Password updated" }).waitFor();
    await page.context().close();
    await set("security", {});
  });

  await t.test("AC-OPS-100 registration that closes while the form is open says so", async () => {
    const page = await open();
    await page.goto(`${web.origin}/register`);
    await page.getByLabel("Full name", { exact: true }).fill("Lee Late");
    await page.getByLabel("Work email", { exact: true }).fill("lee@allowed.example");
    await page.locator("#password").fill(PASSWORD);
    await set("registration", { mode: "CLOSED" });
    await button(page, "Create account").click();
    await page.getByRole("alert").filter({ hasText: "New accounts are by invitation only. Ask the owner of your workspace to invite you." }).waitFor();
    assert.equal(await page.getByLabel("Work email", { exact: true }).inputValue(), "lee@allowed.example");
    assert.ok(await hasFocus(button(page, "Create account")), "the keyboard stays where it was");
    await everyWidth(page, "crm-closed-meanwhile");
    await page.context().close();
  });

  for (const mode of ["INVITATION", "CLOSED"]) {
    const name = mode.toLowerCase();
    await t.test(`AC-OPS-100 registration "${name}": no way to a new account or workspace, and the invited and the demo get in`, async () => {
      await set("registration", { mode, blockedDomains: ["blocked.example"] });
      const page = await open();
      await page.goto(`${web.origin}/login`);
      await page.getByText("New accounts are by invitation.").waitFor();
      assert.equal(await page.getByRole("link", { name: "Create an account" }).count(), 0);
      await everyWidth(page, `crm-${name}-login`);
      await page.goto(`${web.origin}/register`);
      await heading(page, "Registration is closed");
      assert.equal(await page.locator("form").count(), 0);
      await everyWidth(page, `crm-${name}-register`);
      await tabTo(page, page.getByRole("link", { name: "Sign in", exact: true }));
      await page.keyboard.press("Enter");
      await page.waitForURL(/\/login$/);

      await button(page, "Try the demo").click();
      await page.waitForURL(`${web.origin}/w/${ws.id}`);
      await page.getByRole("region", { name: "Demo", exact: true }).waitFor();
      assert.equal(await button(page, "Create your own account").count(), 0);
      await button(page, "Leave the demo").waitFor();
      await quiet(page);
      await everyWidth(page, `crm-${name}-demo`);
      await button(page, "Leave the demo").focus();
      await page.keyboard.press("Enter");
      await page.waitForURL(/\/login$/);

      // An old link of a registration leads nowhere near the closed form.
      for (const [link, title] of [["/verify", "This verification link is incomplete"], [`/verify#token=${"a".repeat(43)}`, "This verification link can’t be used"]]) {
        await page.goto("about:blank");
        await page.goto(web.origin + link);
        if (link !== "/verify") await button(page, "Verify email address").click();
        await heading(page, title);
        assert.equal(await page.locator('a[href="/register"]').count(), 0);
        await page.getByRole("link", { name: "Sign in", exact: true }).waitFor();
        await everyWidth(page, `crm-${name}-verify${link === "/verify" ? "" : "-used"}`);
      }
      await page.getByText("New accounts are by invitation only. Ask the owner of your workspace to invite you.").waitFor();
      await page.context().close();

      const guest = await open();
      await guest.goto(`${web.origin}/invitations/accept#token=${invited[mode]}`);
      await heading(guest, "Join Northwind Studio");
      await everyWidth(guest, `crm-${name}-invited`);
      await guest.setViewportSize({ width: 1440, height: 900 });
      await tabTo(guest, guest.getByLabel("Full name", { exact: true }));
      await guest.keyboard.type("Ivy Invited");
      await tabTo(guest, guest.locator("#password"));
      await guest.keyboard.type(PASSWORD);
      await guest.keyboard.press("Enter");
      await guest.waitForURL(new RegExp(`/w/${second.id}`));
      await guest.context().close();

      const newcomer = await open(nora);
      await newcomer.goto(`${web.origin}/onboarding`);
      await heading(newcomer, "New workspaces are closed");
      assert.equal(await newcomer.locator("form").count(), 0);
      await everyWidth(newcomer, `crm-${name}-onboarding`);
      await newcomer.context().close();
      const owner = await open(sam);
      await owner.goto(`${web.origin}/w/${second.id}`);
      await owner.getByRole("button", { name: /^Current workspace/ }).click();
      await owner.getByRole("menuitem", { name: /Fernhill/ }).waitFor();
      assert.equal(await owner.getByRole("menuitem", { name: /Create workspace/ }).count(), 0);
      await owner.context().close();
    });
  }

  await t.test("a lower number of workspaces is said where one would be created", async () => {
    await set("registration", { mode: "OPEN", workspacesPerUser: 1 });
    const page = await open(sam);
    await page.goto(`${web.origin}/w/${second.id}`);
    await page.getByRole("button", { name: /^Current workspace/ }).click();
    const create = page.getByRole("menuitem", { name: /Create workspace/ });
    await create.getByText("You already own the maximum of 1 workspace.").waitFor();
    assert.equal(await create.getAttribute("aria-disabled"), "true");
    await page.context().close();
  });

  assert.deepEqual(problems, []);
});
