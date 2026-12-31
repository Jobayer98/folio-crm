import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { startStack } from "./stack.mjs";
import { startWeb } from "./web-server.mjs";
import { freePort } from "./free-port.mjs";
import { settled } from "./ui-ready.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });

const json = (status, body, headers = {}) => ({
  status,
  headers: { "Content-Type": "application/json", ...headers },
  body: JSON.stringify(body),
});
const failure = (code, requestId = randomUUID()) => ({ error: { code, message: code, requestId } });

// Auth UI (no API change): shared layout, sign-in/registration navigation, "Forgot password?"
// beside the password label, password requirement from the backend policy, blur validation, visibility toggles,
// keyboard order and focus, password-manager attributes, rate-limit and server-error states, duplicate submission,
// enumeration-safe recovery copy and focus on outcome views. The full flows against the real API stay in
// registration.test.mjs (registration, verification, sessions) and its recovery subtest.
test("auth screens: layout, navigation, validation and states in Chromium", async (t) => {
  const { cleanup } = await startStack(t, "folio_auth_ui_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const web = await startWeb(new URL(await app.getUrl()).port);
  cleanup.push(() => web.close());
  process.env.WEB_ORIGIN = web.origin;

  const browser = await chromium.launch();
  cleanup.push(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const snap = async (name) => shots && page.screenshot({ path: join(shots, `${name}.png`), fullPage: true });
  const focused = () =>
    page.evaluate(() => {
      const el = document.activeElement;
      return el?.getAttribute("aria-label") || el?.textContent?.trim() || el?.id;
    });

  await t.test("sign in: label row, tab order, focus ring and password-manager attributes", async () => {
    await page.goto(`${web.origin}/login`);
    const email = page.getByLabel("Work email", { exact: true });
    await email.waitFor();
    await page.getByRole("heading", { level: 1, name: "Sign in to your account" }).waitFor();
    await snap("login-1440");
    // "Forgot password?" sits on the password label's row, at its end.
    await page.evaluate(() => document.fonts.ready.then(() => {}));
    await settled(page.locator("main"));
    const label = await page.locator("label[for=password]").boundingBox();
    const forgot = page.getByRole("link", { name: "Forgot password?" });
    const link = await forgot.boundingBox();
    const input = await page.locator("#password").boundingBox();
    assert.ok(Math.abs(label.y + label.height / 2 - (link.y + link.height / 2)) < 4, "same row as the label");
    assert.ok(link.x > label.x + label.width, "after the label");
    assert.ok(Math.abs(link.x + link.width - (input.x + input.width)) < 1, "end-aligned with the input");
    assert.equal(await forgot.getAttribute("href"), "/forgot-password");
    // Keyboard order follows the reading order: email, forgot link, password, its toggle, submit, then the footer.
    await email.focus();
    const order = [];
    for (let i = 0; i < 5; i++) {
      await page.keyboard.press("Tab");
      order.push(await focused());
    }
    assert.deepEqual(order, ["Forgot password?", "password", "Show password", "Sign in", "Create an account"]);
    // A visible focus indicator on keyboard focus.
    await page.keyboard.press("Shift+Tab");
    const outline = await page
      .getByRole("button", { name: "Sign in", exact: true })
      .evaluate((el) => `${getComputedStyle(el).outlineStyle} ${getComputedStyle(el).outlineWidth}`);
    assert.equal(outline, "solid 3px");
    // Password managers and autofill.
    assert.equal(await email.getAttribute("autocomplete"), "username");
    assert.equal(await email.getAttribute("name"), "email");
    assert.equal(await email.getAttribute("type"), "email");
    assert.equal(await page.locator("#password").getAttribute("autocomplete"), "current-password");
    assert.equal(await page.locator("#password").getAttribute("name"), "password");
    // Registration is one link away, and back.
    await page.getByRole("link", { name: "Create an account" }).click();
    await page.waitForURL(/\/register$/);
    await page.getByRole("heading", { level: 1, name: "Create your account" }).waitFor();
    await page.getByRole("link", { name: "Sign in", exact: true }).click();
    await page.waitForURL(/\/login$/);
  });

  await t.test("blur validation shows, links and clears field errors", async () => {
    await page.goto(`${web.origin}/login`);
    const email = page.getByLabel("Work email", { exact: true });
    await email.fill("not-an-email");
    await email.press("Tab");
    const message = page.getByText("Enter a valid email address.");
    await message.waitFor();
    assert.equal(await email.getAttribute("aria-invalid"), "true");
    assert.equal(await email.getAttribute("aria-describedby"), "email-error");
    // The tab that moved focus landed on the next control, not on something pushed down by the message.
    assert.equal(await focused(), "Forgot password?");
    await email.fill("sam@example.test");
    await message.waitFor({ state: "detached" });
    assert.equal(await email.getAttribute("aria-invalid"), "false");
    // Leaving an empty password asks for one; the length rule waits for submit.
    await page.locator("#password").focus();
    await page.locator("#password").press("Tab");
    await page.getByText("Enter your password.").waitFor();
    await page.locator("#password").fill("short");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.getByText("Use 12 to 128 characters.").waitFor();
    assert.ok(await page.locator("#password").evaluate((el) => document.activeElement === el));
  });

  await t.test("registration: requirement hint and the password toggle", async () => {
    await page.goto(`${web.origin}/register`);
    const password = page.locator("#password");
    const hint = page.locator("#password-hint");
    assert.equal(await hint.textContent(), "Requirement: Use 12 to 128 characters.");
    assert.equal(await password.getAttribute("aria-describedby"), "password-hint");
    assert.equal(await password.getAttribute("autocomplete"), "new-password");
    await password.fill("x".repeat(11));
    assert.equal(await hint.textContent(), "Requirement: Use 12 to 128 characters.");
    assert.equal(await hint.locator(".password-rule--met").count(), 0);
    // Counted in characters, as the backend counts them: 12 emoji are 12 characters (24 UTF-16 units).
    await password.fill("🙂".repeat(12));
    assert.equal(await hint.textContent(), "Requirement met: Use 12 to 128 characters.");
    assert.equal(await hint.locator(".password-rule--met").count(), 1);
    await password.fill("y".repeat(129));
    assert.equal(await hint.textContent(), "Requirement: Use 12 to 128 characters.");
    await password.fill("correct horse battery");
    assert.equal(await hint.textContent(), "Requirement met: Use 12 to 128 characters.");
    await snap("register-requirement-1440");
    // The toggle controls the field and says what it will do; registration asks for the password once.
    const show = page.getByRole("button", { name: "Show password" });
    assert.equal(await show.getAttribute("aria-controls"), "password");
    await show.click();
    assert.equal(await password.getAttribute("type"), "text");
    await page.getByRole("button", { name: "Hide password" }).click();
    assert.equal(await password.getAttribute("type"), "password");
    assert.equal(await page.locator("input[type=password]").count(), 1);
  });

  await t.test("registration submits once, then the outcome takes focus", async () => {
    await page.goto(`${web.origin}/register`);
    await page.getByLabel("Full name", { exact: true }).fill("Zoë Example");
    await page.getByLabel("Work email", { exact: true }).fill(`zoe.${randomUUID().slice(0, 8)}@example.test`);
    await page.locator("#password").fill("correct horse battery");
    let calls = 0;
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    await page.route("**/api/v1/auth/register", async (route) => {
      calls++;
      await gate;
      await route.fulfill(json(201, { data: { status: "verification_required" } }));
    });
    const submit = page.getByRole("button", { name: "Create account", exact: true });
    // Submit, and once the request is on the wire submit again (requestSubmit ignores the disabled button), then a
    // double click and two Enter presses: still one request. Without the in-flight guard the second submit would abort
    // the first request, which the server may already have acted on, and send another.
    const submitForm = () => page.evaluate(() => document.querySelector("form").requestSubmit());
    await submitForm();
    for (let i = 0; calls === 0 && i < 100; i++) await page.waitForTimeout(50);
    assert.equal(calls, 1);
    await submitForm();
    await submit.dblclick().catch(() => {});
    await page.locator("#password").press("Enter").catch(() => {});
    await page.locator("#password").press("Enter").catch(() => {});
    try {
      await page.getByRole("button", { name: "Creating account…" }).waitFor();
      assert.ok(await page.getByRole("button", { name: "Creating account…" }).isDisabled());
      await page.getByText("Submitting registration…").waitFor();
    } finally {
      release();
    }
    const heading = page.getByRole("heading", { level: 1, name: "Check your email" });
    await heading.waitFor();
    assert.equal(calls, 1);
    assert.ok(await heading.evaluate((el) => document.activeElement === el), "focus moves to the outcome heading");
    assert.equal(await page.getByRole("link", { name: "Back to sign in" }).getAttribute("href"), "/login");
    await page.unroute("**/api/v1/auth/register");
  });

  await t.test("check your email: address, resend with a pause, conflicts and a different address", async () => {
    // A page of its own with a fake clock, so the 60-second pause is stepped through instead of waited for.
    const tab = await context.newPage();
    tab.on("pageerror", (error) => errors.push(error.message));
    try {
      await tab.clock.install();
      const bodies = [];
      let answer = () => json(201, { data: { status: "verification_required" } });
      await tab.route("**/api/v1/auth/register", (route) => {
        bodies.push(route.request().postDataJSON());
        return route.fulfill(answer());
      });
      await tab.goto(`${web.origin}/register`);
      const address = `a.very.long.address.${"x".repeat(40)}@example.test`; // 60-character local part
      await tab.getByLabel("Full name", { exact: true }).fill("Sam Lee");
      await tab.getByLabel("Work email", { exact: true }).fill(address);
      await tab.locator("#password").fill("correct horse battery");
      await tab.getByRole("button", { name: "Create account", exact: true }).click();
      await tab.getByRole("heading", { level: 1, name: "Check your email" }).waitFor();
      await tab.locator(".auth-recipient").getByText(address, { exact: true }).waitFor();
      await tab.getByText("Open the link within 24 hours to verify your account.").waitFor();
      await tab.getByText("Can’t find it? Check your spam or junk folder.").waitFor();
      assert.equal(await tab.getByRole("link", { name: "Back to sign in" }).getAttribute("href"), "/login");
      for (const width of [320, 1440]) {
        await tab.setViewportSize({ width, height: 800 });
        assert.ok(await tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `long address at ${width}`);
      }
      if (shots) await tab.screenshot({ path: join(shots, "register-check-email-1440.png"), fullPage: true });

      // Resend waits 60 seconds after each send.
      const resend = tab.getByRole("button", { name: "Resend verification email" });
      assert.ok(await resend.isDisabled());
      await tab.getByText("You can resend in 60 seconds.").waitFor();
      await tab.clock.runFor(59_000);
      await tab.getByText("You can resend in 1 second.").waitFor();
      assert.ok(await resend.isDisabled());
      await tab.clock.runFor(1_000);
      await tab.getByText("You can resend now.").waitFor();
      await resend.click();
      await tab.getByRole("status").getByText("We sent a new link. Links sent earlier also work until they expire.").waitFor();
      assert.equal(bodies.length, 2);
      assert.deepEqual(bodies[1], bodies[0], "the resend repeats the same registration");
      assert.ok(await resend.isDisabled());
      await tab.getByText("You can resend in 60 seconds.").waitFor();

      // The server's limit wins: a 429 extends the pause to its Retry-After.
      await tab.clock.runFor(60_000);
      answer = () => json(429, failure("RATE_LIMITED"), { "Retry-After": "300" });
      await resend.click();
      await tab.getByRole("alert").getByText("Too many attempts. Try again in about 5 minutes.").waitFor();
      await tab.getByText("You can resend in 300 seconds.").waitFor();
      assert.ok(await resend.isDisabled());

      // A conflict for the same details means the address was verified meanwhile.
      await tab.clock.runFor(300_000);
      answer = () => json(409, failure("REGISTRATION_CONFLICT"));
      await resend.click();
      await tab.getByRole("alert").getByText("This email address may already be verified. Try signing in.").waitFor();
      assert.equal(bodies.length, 4);

      // A different address: back to the form, name and password kept, email empty and focused.
      await tab.getByRole("button", { name: "Use a different email address" }).click();
      const email = tab.getByLabel("Work email", { exact: true });
      await email.waitFor();
      assert.equal(await email.inputValue(), "");
      assert.ok(await email.evaluate((el) => document.activeElement === el));
      assert.equal(await tab.getByLabel("Full name", { exact: true }).inputValue(), "Sam Lee");
      assert.equal(await tab.locator("#password").inputValue(), "correct horse battery");
      assert.equal(await tab.locator("main").getByRole("alert").count(), 0, "the resend errors are gone");
      answer = () => json(201, { data: { status: "verification_required" } });
      await email.fill("sam@example.test");
      await tab.getByRole("button", { name: "Create account", exact: true }).click();
      await tab.locator(".auth-recipient").getByText("sam@example.test", { exact: true }).waitFor();
      assert.equal(bodies.at(-1).email, "sam@example.test");
    } finally {
      await tab.close();
    }
  });

  await t.test("verification: confirmation, unusable link and the ways forward", async () => {
    await page.goto(`${web.origin}/verify#token=${"a".repeat(43)}`);
    await page.getByRole("heading", { level: 1, name: "Verify your email address" }).waitFor();
    await page.getByText("Confirm your email address to activate your Folio CRM account.").waitFor();
    await snap("verify-confirm-1440");
    await page.route("**/api/v1/auth/verify", (route) => route.fulfill(json(400, failure("INVALID_VERIFICATION"))), { times: 1 });
    await page.getByRole("button", { name: "Verify email address" }).click();
    const unusable = page.getByRole("heading", { level: 1, name: "This verification link can’t be used" });
    await unusable.waitFor();
    assert.ok(await unusable.evaluate((el) => document.activeElement === el));
    await page.getByText("For a new link, register again with the same email address and password.").waitFor();
    assert.equal(await page.getByRole("link", { name: "Get a new link" }).getAttribute("href"), "/register");
    await snap("verify-unusable-1440");
    // A temporary failure keeps the confirmation and offers a retry with a reference.
    await page.goto(`${web.origin}/verify#token=${"b".repeat(43)}`);
    const reference = randomUUID();
    await page.route("**/api/v1/auth/verify", (route) => route.fulfill(json(503, failure("UNAVAILABLE", reference))), { times: 1 });
    await page.getByRole("button", { name: "Verify email address" }).click();
    await page.getByText(`Reference: ${reference}`).waitFor();
    await page.getByRole("button", { name: "Try again" }).waitFor();
  });

  await t.test("rate limit says how long to wait; server failures show a reference", async () => {
    await page.goto(`${web.origin}/login`);
    await page.getByLabel("Work email", { exact: true }).fill("sam@example.test");
    await page.locator("#password").fill("correct horse battery");
    const limited = randomUUID();
    await page.route("**/api/v1/auth/login", (route) => route.fulfill(json(429, failure("RATE_LIMITED", limited), { "Retry-After": "840" })), { times: 1 });
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.getByRole("alert").getByText("Too many attempts. Try again in about 14 minutes.").waitFor();
    // The user can act on this one from the message alone: no reference.
    assert.equal(await page.getByText(`Reference: ${limited}`).count(), 0);
    await snap("login-rate-limited-1440");
    // A short window reads as about a minute; a missing header keeps the generic wording.
    await page.route("**/api/v1/auth/login", (route) => route.fulfill(json(429, failure("RATE_LIMITED"), { "Retry-After": "12" })), { times: 1 });
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.getByText("Too many attempts. Try again in about a minute.").waitFor();
    await page.route("**/api/v1/auth/login", (route) => route.fulfill(json(429, failure("RATE_LIMITED"))), { times: 1 });
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.getByText("Too many attempts. Please wait before trying again.").waitFor();
    // Bad credentials keep the existing, non-enumerating wording and no reference.
    const denied = randomUUID();
    await page.route("**/api/v1/auth/login", (route) => route.fulfill(json(401, failure("UNAUTHORIZED", denied))), { times: 1 });
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.getByText("Unable to authenticate with these credentials.").waitFor();
    assert.equal(await page.getByText(`Reference: ${denied}`).count(), 0);
    // A service failure carries the request reference for support.
    await page.goto(`${web.origin}/forgot-password`);
    await page.getByLabel("Email", { exact: true }).fill("sam@example.test");
    const unavailable = randomUUID();
    await page.route("**/api/v1/auth/forgot-password", (route) => route.fulfill(json(503, failure("UNAVAILABLE", unavailable))), { times: 1 });
    await page.getByRole("button", { name: "Send reset link" }).click();
    await page.getByText("The service is temporarily unavailable. Please try again.").waitFor();
    await page.getByText(`Reference: ${unavailable}`).waitFor();
    await snap("forgot-unavailable-1440");
  });

  await t.test("recovery copy is the same for any address, and the outcome takes focus", async () => {
    await page.goto(`${web.origin}/forgot-password`);
    await page.getByLabel("Email", { exact: true }).fill(`nobody.${randomUUID().slice(0, 8)}@example.test`);
    await page.getByRole("button", { name: "Send reset link" }).click();
    const heading = page.getByRole("heading", { level: 1, name: "Check your inbox" });
    await heading.waitFor();
    await page
      .getByRole("status")
      .getByText("If this email belongs to a verified account, you’ll receive a reset link. It expires in 30 minutes.")
      .waitFor();
    assert.ok(await heading.evaluate((el) => document.activeElement === el));
    // Incomplete links explain themselves and offer the way forward.
    await page.goto(`${web.origin}/reset-password#token=short`);
    await page.getByRole("heading", { level: 1, name: "This reset link is incomplete" }).waitFor();
    assert.equal(await page.getByRole("link", { name: "Request a new link" }).getAttribute("href"), "/forgot-password");
    await page.goto(`${web.origin}/verify`);
    await page.getByRole("heading", { level: 1, name: "This verification link is incomplete" }).waitFor();
    // An expired or used reset link (the API answers INVALID_RESET for all three) offers a new one.
    await page.goto(`${web.origin}/reset-password#token=${"a".repeat(43)}`);
    await page.locator("#password").fill("correct horse battery");
    await page.locator("#confirmation").fill("correct horse battery");
    await page.route("**/api/v1/auth/reset-password", (route) => route.fulfill(json(400, failure("INVALID_RESET"))), { times: 1 });
    await page.getByRole("button", { name: "Update password" }).click();
    const invalid = page.getByRole("heading", { level: 1, name: "This reset link can’t be used" });
    await invalid.waitFor();
    await page.getByRole("alert").getByText("This reset link is invalid, expired, or already used.").waitFor();
    assert.ok(await invalid.evaluate((el) => document.activeElement === el));
    await snap("reset-invalid-1440");
  });

  await t.test("mobile: logo above the form, no side panel, no sideways scroll", async () => {
    for (const width of [320, 375]) {
      await page.setViewportSize({ width, height: 740 });
      for (const route of ["login", "register", "forgot-password"]) {
        await page.goto(`${web.origin}/${route}`);
        await page.getByRole("heading", { level: 1 }).waitFor();
        assert.equal(await page.locator(".auth-card-panel:visible").count(), 0);
        const logo = await page.locator(".auth-logo").boundingBox();
        const heading = await page.getByRole("heading", { level: 1 }).boundingBox();
        assert.ok(logo.y + logo.height <= heading.y, `${route} logo above the heading at ${width}`);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${route} at ${width}`);
        await snap(`${route}-${width}`);
      }
    }
    await page.setViewportSize({ width: 768, height: 1024 });
    await page.goto(`${web.origin}/register`);
    await page.getByRole("heading", { level: 1 }).waitFor();
    await snap("register-768");
  });

  await t.test("sign in and registration: panel from 900 px, on one screen at laptop height, logo below", async () => {
    for (const route of ["login", "register"]) {
      for (const [width, height, panel] of [[899, 900, false], [900, 900, true], [1280, 720, true], [1440, 900, true]]) {
        await page.setViewportSize({ width, height });
        await page.goto(`${web.origin}/${route}`);
        await page.getByRole("heading", { level: 1 }).waitFor();
        assert.equal(await page.locator(".auth-card-panel").isVisible(), panel, `${route} panel at ${width}`);
        assert.equal(await page.locator(".auth-logo--compact").isVisible(), !panel, `${route} logo at ${width}`);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${route} at ${width}`);
        if (panel) {
          const submit = await page.locator("button[type=submit]").boundingBox();
          assert.ok(submit.y + submit.height <= height, `${route} submit on screen at ${width}x${height}`);
        }
        await snap(`${route}-${width}x${height}`);
      }
    }
  });

  assert.deepEqual(errors, []);
});
