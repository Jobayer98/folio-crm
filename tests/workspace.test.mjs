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
  const origin = await startServer(t, [require.resolve("next/dist/bin/next"), "start", "-H", "127.0.0.1", "-p", "0"], "apps/web", /Ready in/i);
  const response = await fetch(origin);
  assert.equal(response.status, 200);
  assert.match(await response.text(), /<h1>Welcome to Folio CRM<\/h1>/);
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
