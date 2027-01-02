import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { createRequire } from "node:module";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { checkHomeLayout } from "../apps/api/tests/auth-layout.mjs";

// These startup checks must never create an operator in a developer's local database.
const env = {
  ...process.env, ...parseEnv(readFileSync(new URL("../.env.example", import.meta.url), "utf8")),
  OPERATOR_BOOTSTRAP_EMAIL: "", OPERATOR_API_PORT: "0",
};

// Each child binds its own OS-assigned loopback port.
async function startServer(t, args, cwd, ready, environment = env) {
  const child = spawn(process.execPath, args, { cwd, env: environment, stdio: ["ignore", "pipe", "pipe"] });
  const closed = once(child, "close");
  let output = "";
  for (const stream of [child.stdout, child.stderr]) {
    stream.on("data", (chunk) => { output += chunk.toString(); });
  }
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await closed;
  });
  const deadline = Date.now() + 30000;
  while (!ready.test(output)) {
    assert.ok(child.exitCode === null && Date.now() < deadline, output);
    await delay(100);
  }
  const origin = output.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
  assert.ok(origin, "Expected the child to report its listening address");
  return origin;
}

/** Swagger draws a long document's operations only near the viewport, so this scrolls from the top until one is there. */
async function reveal(page, operation) {
  await page.locator(".opblock").first().waitFor();
  await page.evaluate(() => window.scrollTo(0, 0));
  for (let step = 0; step < 200 && (await operation.count()) === 0; step += 1) {
    await page.mouse.wheel(0, 300);
    await delay(50);
  }
  return operation;
}

test("web serves the Folio home page", async (t) => {
  const require = createRequire(new URL("../apps/web/package.json", import.meta.url));
  const { chromium } = createRequire(new URL("../apps/api/package.json", import.meta.url))("playwright");
  const browser = await chromium.launch();
  // Registered before the server: cleanup runs in this order, and a stopping server waits for the browser's connections.
  t.after(() => browser.close());
  const origin = await startServer(t, [require.resolve("next/dist/bin/next"), "start", "-H", "127.0.0.1", "-p", "0"], "apps/web", /Ready in/i);
  const response = await fetch(origin);
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.equal(html.match(/<h1>(.*?)<\/h1>/)?.[1].replace(/<[^>]*>/g, ""), "Sales, beautifully organized.");
  assert.match(html, /Sample pricing/);
  assert.match(response.headers.get("content-security-policy"), /script-src [^;]*'nonce-/);
  const page = await browser.newPage({ reducedMotion: "reduce" });
  page.setDefaultTimeout(10000);
  const errors = [];
  const unexpected = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.origin !== origin || url.pathname.startsWith("/api/")) unexpected.push(url.pathname);
  });
  await page.goto(origin);
  await checkHomeLayout(page);
  await page.locator("main [data-play]").first().waitFor();
  assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).scrollBehavior), "auto");
  assert.equal(await page.evaluate(() => document.getAnimations().length), 0);
  const preview = page.getByRole("region", { name: "Example sales workspace" });
  await preview.getByText("£28,600").waitFor();
  await preview.getByRole("button", { name: "Forecast" }).press("Enter");
  await preview.getByText("£10,855").waitFor();
  assert.equal(await preview.getByRole("meter").count(), 4);
  await preview.getByRole("button", { name: "Pipeline" }).press("Space");
  await preview.getByText("£28,600").waitFor();
  await page.getByRole("navigation").getByRole("link", { name: "Pricing" }).click();
  await page.waitForURL(`${origin}/#pricing`);
  const pricing = page.getByRole("region", { name: "Plans for your team" });
  const seats = pricing.getByRole("combobox", { name: "Team size" });
  const plan = (name) => pricing.getByRole("article", { name });
  assert.equal(await pricing.getByRole("article").count(), 3);
  await plan("Growth").getByText("$75 / month").waitFor();
  await plan("Starter").getByText("Too small for 5 seats").waitFor();
  for (const [count, tier, total] of [[1, "Starter", "$0"], [3, "Starter", "$0"], [4, "Growth", "$60"],
    [10, "Growth", "$150"], [11, "Business", "$319"], [50, "Business", "$1,450"]]) {
    await seats.press("Enter");
    await page.getByRole("option", { name: count === 1 ? "1 seat" : `${count} seats`, exact: true }).click();
    await plan(tier).getByText("Suggested").waitFor();
    await plan(tier).getByText(`${total} / month`, { exact: true }).waitFor();
    assert.equal(await pricing.getByText("Suggested").count(), 1);
  }
  await page.getByRole("link", { name: "Back to top" }).click();
  await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
  for (const width of [320, 375, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width, "enlarged text should wrap");
    assert.ok(await page.locator("h1").evaluate((title) => title.scrollWidth <= title.clientWidth));
  }
  await page.evaluate(() => { document.documentElement.style.removeProperty("font-size"); });
  await page.setViewportSize({ width: 375, height: 812 });
  const menu = page.locator("nav > details > summary");
  await menu.press("Enter");
  await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(() => document.activeElement.hash), "#workflow");
  await page.keyboard.press("Escape");
  assert.ok(await menu.evaluate((element) => element === document.activeElement));
  await menu.click();
  await page.locator("nav").getByRole("link", { name: "How it works" }).click();
  await page.waitForURL(`${origin}/#workflow`);
  assert.equal(await page.locator("nav details[open]").count(), 0);
  const faces = new Set();
  for (const item of ["Open a deal", "Plan the follow‑up", "Record the win", "Capture a lead"]) {
    await page.locator("#workflow summary", { hasText: item }).press("Enter");
    assert.equal(await page.locator("#workflow details[open] p:visible").count(), 1);
    faces.add(await page.locator("#workflow [data-symbol] path:visible").getAttribute("d"));
  }
  assert.equal(faces.size, 4);
  for (const summary of await page.locator("#faq summary").all()) {
    await summary.press("Space");
    assert.ok(await summary.evaluate((node) => node.parentElement.open));
  }
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 375);
  await page.getByRole("link", { name: "Back to top" }).click();
  await page.emulateMedia({ reducedMotion: "no-preference" });
  // Start a fresh visit. The keyboard pass above already brought the FAQ into focus.
  await page.reload();
  // The product preview pushes the illustration below the fold on phones. It plays on entering the viewport.
  await page.locator("div:has(> svg #plane)").scrollIntoViewIfNeeded();
  await page.getByRole("button", { name: "Replay paper flight" }).click();
  await page.waitForFunction(() => document.getAnimations().some((animation) => animation.playState === "running"));
  assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).scrollBehavior), "smooth");
  await page.locator("main a[href='#workflow']").click();
  await page.waitForFunction(() => Math.abs(document.querySelector("#workflow").getBoundingClientRect().top) < 2);
  await page.locator("#faq").evaluate((section) => section.scrollIntoView({ behavior: "instant" }));
  await page.locator("#faq[data-arrived]").waitFor();
  // Reverse a disclosure before it finishes. The browser owns the open state and the final height.
  const question = page.locator("#faq details").first();
  const closedHeight = await question.evaluate((element) => element.offsetHeight);
  await question.evaluate(async (element) => {
    const summary = element.querySelector("summary");
    summary.click();
    await new Promise(requestAnimationFrame);
    summary.click();
  });
  await page.waitForFunction((height) => {
    const element = document.querySelector("#faq details");
    return !element.open && element.offsetHeight === height;
  }, closedHeight);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.waitForFunction(() => !document.getAnimations().length);
  assert.deepEqual(unexpected, []);
  await page.getByRole("link", { name: "Get started" }).click();
  await page.waitForURL(`${origin}/register`);
  await page.getByRole("button", { name: "Create account", exact: true }).waitFor();
  await page.emulateMedia({ reducedMotion: "no-preference" });
  assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).scrollBehavior), "auto");
  assert.deepEqual(errors, []);

  const plain = await browser.newPage({ javaScriptEnabled: false });
  await plain.goto(origin);
  await plain.getByRole("link", { name: "Sign in" }).click();
  await plain.waitForURL(`${origin}/login`);
  await plain.getByRole("heading", { level: 1, name: "Sign in to your account" }).waitFor();
});

test("web serves the public product pages and their interactive guides", async (t) => {
  const require = createRequire(new URL("../apps/web/package.json", import.meta.url));
  const { chromium } = createRequire(new URL("../apps/api/package.json", import.meta.url))("playwright");
  const browser = await chromium.launch();
  // Registered before the server: cleanup runs in this order, and a stopping server waits for the browser's connections.
  t.after(() => browser.close());
  const origin = await startServer(t, [require.resolve("next/dist/bin/next"), "start", "-H", "127.0.0.1", "-p", "0"],
    "apps/web", /Ready in/i);
  const page = await browser.newPage({ reducedMotion: "reduce", permissions: ["clipboard-read", "clipboard-write"] });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.origin !== origin || url.pathname.startsWith("/api/")) errors.push(url.pathname);
  });
  const titles = new Set();
  const paths = ["features", "solutions", "pricing", "about", "help", "contact", "privacy", "terms"];
  for (const path of paths) {
    const response = await page.goto(`${origin}/${path}`);
    assert.equal(response.status(), 200);
    await page.locator("main h1").waitFor();
    await page.evaluate(() => document.fonts.ready);
    assert.equal(await page.locator("h1").count(), 1);
    assert.equal(await page.locator(`footer a[href="/${path}"]`).count(), 1);
    titles.add(await page.title());
    for (const width of [320, 390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 860 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width, `${path} at ${width}`);
      assert.equal(await page.getByRole("banner").evaluate((el) => el.scrollWidth <= el.clientWidth), true, path);
      assert.equal(await page.evaluate(() => document.getAnimations().length), 0);
    }
  }
  assert.equal(titles.size, paths.length);
  await page.locator("nav > div summary").click();
  await page.locator("nav").getByRole("link", { name: "Help Center" }).click();
  const search = page.getByRole("searchbox");
  await search.fill("pipeline");
  assert.equal(await page.locator("main details").count(), 1);
  await page.locator("main summary").press("Enter");
  await page.locator("main details[open] p").waitFor();
  await search.fill("zzzz");
  await page.getByRole("button", { name: "Clear search" }).click();
  assert.equal(await page.locator("main details").count(), 8);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.locator("nav > details > summary").click();
  await page.locator("nav").getByRole("link", { name: "Solutions" }).click();
  await page.getByRole("button", { name: "Retailers" }).click();
  await page.getByRole("heading", { name: /showroom visit/ }).waitFor();
  await page.getByRole("button", { name: "B2B sales" }).click();
  await page.getByRole("heading", { name: /renewal call/ }).waitFor();
  await page.locator("footer a[href='/pricing']").click();
  await page.getByRole("article", { name: "Business" }).getByText("$29", { exact: true }).waitFor();
  await page.getByText("Who can change billing?").click();
  await page.getByText(/Only the workspace owner/).waitFor();
  await page.getByRole("link", { name: "Ask about pricing" }).click();
  const copy = page.getByRole("button", { name: "Copy message" });
  await copy.waitFor();
  assert.equal(await copy.isDisabled(), true);
  await page.getByRole("textbox", { name: "Your message" }).fill("Seats & limits?");
  assert.equal(await page.getByRole("link", { name: "Open email app" }).getAttribute("href"),
    "mailto:sales@folio.com?subject=Sales%20and%20pricing&body=Seats%20%26%20limits%3F");
  await page.getByRole("button", { name: /Support and general/ }).click();
  assert.equal(await page.getByRole("link", { name: "Open email app" }).getAttribute("href"),
    "mailto:info@folio.com?subject=Support%20and%20general%20enquiries&body=Seats%20%26%20limits%3F");
  await copy.click();
  await page.getByText(/^Copied\./).waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), "Seats & limits?");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.locator("footer a[href='/features']").click();
  await page.waitForURL(`${origin}/features`);
  await page.getByRole("heading", { name: "Inside your workspace" }).waitFor();
  assert.equal(await page.locator("main > div").first().evaluate((element) => getComputedStyle(element).animationDuration), "0.2s");
  assert.equal(await page.evaluate(() => scrollY), 0);
  await page.emulateMedia({ reducedMotion: "reduce" });
  assert.equal(await page.evaluate(() => document.getAnimations().length), 0);
  assert.deepEqual(errors, []);
});

test("the platform admin serves its sign-in page and passes nothing on but its own API", async (t) => {
  const require = createRequire(new URL("../apps/admin/package.json", import.meta.url));
  const origin = await startServer(t, [require.resolve("next/dist/bin/next"), "start", "-H", "127.0.0.1", "-p", "0"], "apps/admin", /Ready in/i, { ...env, OPERATOR_API_URL: "http://127.0.0.1:9" });
  const page = await fetch(`${origin}/login`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Sign in/);
  assert.match(page.headers.get("content-security-policy"), /script-src [^;]*'nonce-/);
  assert.match(page.headers.get("content-security-policy"), /frame-ancestors 'none'/);
  for (const path of ["/api/v1/auth/me", "/api/v1/workspaces", "/api/docs", "/api/v1/operatorx", "/api/v1/operator/../auth/me"]) assert.equal((await fetch(origin + path)).status, 404, path);
});

test("API starts and rejects an unknown route", async (t) => {
  // Production requires the trusted-proxy list (D23, D48); its refusal without one is unit-tested with the config.
  const origin = await startServer(t, ["dist/main.js"], "apps/api", /API listening at http:\/\/127\.0\.0\.1:\d+/, { ...env, API_PORT: "0", NODE_ENV: "production", TRUSTED_PROXIES: "127.0.0.1", ADMIN_ORIGIN: "https://admin.folio.example", OPERATOR_API_PORT: "0", BLOB_DIR: mkdtempSync(join(tmpdir(), "folio-blobs-")) });
  const response = await fetch(`${origin}/unmapped`);
  assert.equal(response.status, 404);
  assert.equal((await response.json()).error.code, "NOT_FOUND");
  assert.equal((await fetch(`${origin}/api/docs-json`)).status, 404);
  assert.equal((await fetch(`${origin}/api/docs`)).status, 404);
});

test("development Swagger serves the generated contract", async (t) => {
  const origin = await startServer(t, ["dist/main.js"], "apps/api", /API listening at http:\/\/127\.0\.0\.1:\d+/, { ...env, API_PORT: "0", NODE_ENV: "development" });
  const ui = await fetch(`${origin}/api/docs`);
  assert.equal(ui.status, 200);
  assert.match(await ui.text(), /swagger-ui/i);
  const require = createRequire(new URL("../apps/api/package.json", import.meta.url));
  const browser = await require("playwright").chromium.launch();
  try {
    const page = await browser.newPage();
    await page.goto(`${origin}/api/docs`);
    const operation = await reveal(page, page.locator("#operations-auth-getCurrentIdentity"));
    await operation.locator(".opblock-summary").click();
    await operation.getByRole("button", { name: "Try it out" }).click();
    const result = page.waitForResponse(response => response.url() === `${origin}/api/v1/auth/me`);
    await operation.getByRole("button", { name: "Execute" }).click();
    assert.equal((await result).status(), 401);
    for (const [id, path] of [["forgotPassword","forgot-password"],["resetPassword","reset-password"]]) {
      const recovery = await reveal(page, page.locator(`#operations-auth-${id}`));
      await recovery.locator(".opblock-summary").click();
      await recovery.getByRole("button", { name: "Try it out" }).click();
      await recovery.getByRole("textbox", {name: /Origin/}).fill(origin);
      await recovery.getByRole("textbox", {name: /X-CSRF-Token/i}).fill("fictional-proof");
      const denied = page.waitForResponse(response => response.url() === `${origin}/api/v1/auth/${path}`);
      await recovery.getByRole("button", { name: "Execute" }).click();
      assert.equal((await denied).status(), 403);
    }
  } finally {
    await browser.close();
  }
  const spec = await fetch(`${origin}/api/docs-json`);
  assert.equal(spec.status, 200);
  assert.deepEqual(await spec.json(), JSON.parse(readFileSync(new URL("../docs/openapi.json", import.meta.url), "utf8")));
});

test("worker starts, answers its health check and stays running", async (t) => {
  // Liveness needs neither PostgreSQL nor Redis, so a restart loop cannot follow from their outage.
  const origin = await startServer(t, ["dist/main.js"], "apps/worker", /health checks at http:\/\/127\.0\.0\.1:\d+/, { ...env, WORKER_HEALTH_PORT: "0" });
  assert.equal((await fetch(`${origin}/health/live`)).status, 200);
  assert.equal((await fetch(`${origin}/anything`)).status, 404);
});

test("worker refuses to start without the relay's credentials", () => {
  const { RELAY_DB_PASSWORD, ...incomplete } = env;
  assert.throws(
    () => execFileSync(process.execPath, ["dist/main.js"], { cwd: "apps/worker", env: incomplete, timeout: 15000, stdio: "pipe" }),
    (error) => error.status === 1 && /RELAY_DB_PASSWORD/.test(error.stderr.toString()),
  );
});
