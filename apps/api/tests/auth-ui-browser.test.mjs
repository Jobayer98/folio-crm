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

const json = (status, body, headers = {}) => ({
  status,
  headers: { "Content-Type": "application/json", ...headers },
  body: JSON.stringify(body),
});
const failure = (code, requestId = randomUUID()) => ({ error: { code, message: code, requestId } });

// Auth UI refinement (M02 pages, no API change): shared layout, sign-in/registration navigation, "Forgot password?"
// beside the password label, password requirement from the backend policy, blur validation, visibility toggles,
// keyboard order and focus, password-manager attributes, rate-limit and server-error states, duplicate submission,
// enumeration-safe recovery copy and focus on outcome views. The full flows against the real API stay in
// registration.test.mjs (registration, verification, sessions) and its recovery subtest.
test("auth screens: layout, navigation, validation and states in Chromium", async (t) => {
  const { cleanup } = await startStack(t, "folio_auth_ui_test");
  const app = await createApp();
  await app.listen(0, "127.0.0.1");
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
    const email = page.getByLabel("Email", { exact: true });
    await email.waitFor();
    await page.getByRole("heading", { level: 1, name: "Sign in" }).waitFor();
    await snap("login-1440");
    // "Forgot password?" sits on the password label's row, at its end.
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
    assert.deepEqual(order, ["Forgot password?", "password", "Show password", "Sign in", "Create account"]);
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
    await page.getByRole("link", { name: "Create account" }).click();
    await page.waitForURL(/\/register$/);
    await page.getByRole("heading", { level: 1, name: "Create your account" }).waitFor();
    await page.getByRole("link", { name: "Sign in", exact: true }).click();
    await page.waitForURL(/\/login$/);
  });

  await t.test("blur validation shows, links and clears field errors", async () => {
    await page.goto(`${web.origin}/login`);
    const email = page.getByLabel("Email", { exact: true });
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

  await t.test("registration: requirement hint, independent toggles and matching passwords", async () => {
    await page.goto(`${web.origin}/register`);
    const password = page.locator("#password");
    const confirmation = page.locator("#confirm-password");
    const hint = page.locator("#password-hint");
    assert.equal(await hint.textContent(), "Requirement: Use 12 to 128 characters.");
    assert.equal(await password.getAttribute("aria-describedby"), "password-hint");
    assert.equal(await password.getAttribute("autocomplete"), "new-password");
    assert.equal(await confirmation.getAttribute("autocomplete"), "new-password");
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
    // Each toggle controls its own field and says what it will do.
    const showConfirmation = page.getByRole("button", { name: "Show confirm password" });
    assert.equal(await showConfirmation.getAttribute("aria-controls"), "confirm-password");
    await showConfirmation.click();
    assert.equal(await confirmation.getAttribute("type"), "text");
    assert.equal(await password.getAttribute("type"), "password");
    await page.getByRole("button", { name: "Hide confirm password" }).click();
    assert.equal(await confirmation.getAttribute("type"), "password");
    // A mismatch shows when the user leaves the field, and clears as they fix it.
    await confirmation.fill("correct horse batter");
    await confirmation.press("Tab");
    await page.getByText("Passwords must match.").waitFor();
    await confirmation.fill("correct horse battery");
    await page.getByText("Passwords must match.").waitFor({ state: "detached" });
  });

  await t.test("registration submits once, then the outcome takes focus", async () => {
    await page.goto(`${web.origin}/register`);
    await page.getByLabel("Name", { exact: true }).fill("Zoë Example");
    await page.getByLabel("Email", { exact: true }).fill(`zoe.${randomUUID().slice(0, 8)}@example.test`);
    await page.locator("#password").fill("correct horse battery");
    await page.locator("#confirm-password").fill("correct horse battery");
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
    await page.locator("#confirm-password").press("Enter").catch(() => {});
    await page.locator("#confirm-password").press("Enter").catch(() => {});
    try {
      await page.getByRole("button", { name: "Creating account…" }).waitFor();
      assert.ok(await page.getByRole("button", { name: "Creating account…" }).isDisabled());
      await page.getByText("Submitting registration…").waitFor();
    } finally {
      release();
    }
    const heading = page.getByRole("heading", { level: 1, name: "Check your inbox" });
    await heading.waitFor();
    assert.equal(calls, 1);
    assert.ok(await heading.evaluate((el) => document.activeElement === el), "focus moves to the outcome heading");
    assert.equal(await page.getByRole("link", { name: "Back to sign in" }).getAttribute("href"), "/login");
    await page.unroute("**/api/v1/auth/register");
  });

  await t.test("rate limit says how long to wait; server failures show a reference", async () => {
    await page.goto(`${web.origin}/login`);
    await page.getByLabel("Email", { exact: true }).fill("sam@example.test");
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

  await t.test("mobile: logo above the form, no brand panel, no sideways scroll", async () => {
    for (const width of [320, 375]) {
      await page.setViewportSize({ width, height: 740 });
      for (const route of ["login", "register", "forgot-password"]) {
        await page.goto(`${web.origin}/${route}`);
        await page.getByRole("heading", { level: 1 }).waitFor();
        assert.ok(!(await page.locator(".auth-brand").isVisible()));
        const logo = await page.locator(".auth-logo--compact").boundingBox();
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

  assert.deepEqual(errors, []);
});
