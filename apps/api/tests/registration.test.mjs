import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createRequire } from "node:module";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { registration } from "@folio/contracts/auth";
import { createDatabase } from "@folio/database";
import { sql } from "drizzle-orm";
import { chromium } from "playwright";
import { DockerComposeEnvironment, Wait } from "testcontainers";
import { checkRecovery } from "./recovery.mjs";
import { checkSessions } from "./sessions.mjs";
import { checkAuthLayout } from "./auth-layout.mjs";
import { createApp } from "../dist/app.js";
import { startWorker } from "../dist/worker.js";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const exec = promisify(execFile);
const example = { name: "  Zoë 李  ", email: "  Sam+CRM@Example.test ", password: randomUUID() };

test("shared registration boundaries count Unicode and normalized email bytes", () => {
  const longDomain = `${"b".repeat(63)}.${"c".repeat(63)}.${"d".repeat(56)}`;
  const address = `${"a".repeat(64)}@${longDomain}.test`;
  for (const [key, accepted, rejected] of [
    ["name", "🍀".repeat(200), "🍀".repeat(201)],
    ["name", "Q", "   "],
    ["email", address, `${address}t`],
    ["email", "q@example.test", "invalid"],
    ["password", "🍀".repeat(128), "🍀".repeat(129)],
    ["password", " ".repeat(12), " ".repeat(11)],
  ]) {
    assert.equal(registration.safeParse({ ...example, [key]: accepted }).success, true, key);
    assert.equal(registration.safeParse({ ...example, [key]: rejected }).success, false, key);
  }
});

async function startWeb(port) {
  const require = createRequire(new URL("../../web/package.json", import.meta.url));
  const child = spawn(
    process.execPath,
    [require.resolve("next/dist/bin/next"), "start", "-H", "127.0.0.1", "-p", "0"],
    {
      cwd: `${root}/apps/web`,
      env: { ...process.env, NODE_ENV: "production", API_PORT: port },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  const closed = once(child, "close");
  let output = "";
  let origin;
  const timeout = setTimeout(() => child.kill(), 30000);
  try {
    for await (const chunk of child.stdout.iterator({ destroyOnReturn: false })) {
      output += chunk.toString();
      if (/Ready in/i.test(output)) {
        origin = output.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
        break;
      }
    }
    assert.ok(origin, "Web failed to start");
    return {
      origin,
      close: async () => {
        child.kill();
        await closed;
      },
    };
  } catch (error) {
    child.kill();
    await closed;
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

test("registration and verification through PostgreSQL, Redis, Mailpit and Chromium", async (t) => {
  const credentials = {
    PGDATABASE: "folio_register_test",
    POSTGRES_PASSWORD: randomUUID(),
    MIGRATION_PASSWORD: randomUUID(),
    APP_DB_PASSWORD: randomUUID(), RELAY_DB_PASSWORD: randomUUID(),
    REDIS_PASSWORD: randomUUID(),
  };
  const stack = await new DockerComposeEnvironment(root, "docker-compose.yml")
    .withProfiles("mail")
    .withEnvironment({ ...credentials, PGPORT: "0", REDIS_PORT: "0", MAILPIT_PORT: "0" })
    .withWaitStrategy("postgres-1", Wait.forHealthCheck())
    .withWaitStrategy("redis-1", Wait.forHealthCheck())
    .withWaitStrategy("mailpit-1", Wait.forHttp("/readyz", 8025))
    .up();
  try {
    const postgres = stack.getContainer("postgres-1");
    const redis = stack.getContainer("redis-1");
    const mail = stack.getContainer("mailpit-1");
    Object.assign(process.env, credentials, {
      NODE_ENV: "test",
      PGHOST: postgres.getHost(),
      PGPORT: String(postgres.getMappedPort(5432)),
      REDIS_HOST: redis.getHost(),
      REDIS_PORT: String(redis.getMappedPort(6379)),
      MAILPIT_PORT: String(mail.getMappedPort(8025)),
    });
    await exec(process.execPath, ["packages/database/dist/migrate.js"], { cwd: root });
    const storage = createDatabase(process.env);
    const app = await createApp();
    let worker;
    try {
      await app.listen(0, "127.0.0.1");
      const base = await app.getUrl();
      const web = await startWeb(new URL(base).port);
      try {
        process.env.WEB_ORIGIN = web.origin;
        process.env.WORKER_HEALTH_PORT = "0";
        worker = await startWorker({ relayIntervalMs: 50, retryBaseMs: 200 });
        const api = `${base}/api/v1/auth/`;
        const csrf = await fetch(`${api}csrf`);
        assert.equal(csrf.headers.get("cache-control"), "no-store");
        assert.match(csrf.headers.get("set-cookie"), /HttpOnly/i);
        const headers = {
          "Content-Type": "application/json",
          Origin: web.origin,
          "X-CSRF-Token": (await csrf.json()).data.token,
          Cookie: csrf.headers.get("set-cookie").split(";")[0],
        };
        const post = (route, body, extra = {}) =>
          fetch(api + route, {
            method: "POST",
            headers: { ...headers, ...extra },
            body: JSON.stringify(body),
          });
        assert.equal((await post("register", example, { Origin: "https://other.example" })).status, 403);
        assert.equal((await post("register", example, { Cookie: "" })).status, 403);
        assert.equal((await post("register", example, { "X-CSRF-Token": "" })).status, 403);
        for (const body of [
          { ...example, role: "owner" },
          { ...example, password: null },
          { ...example, email: "broken" },
          {},
          { ...example, name: "" },
        ]) {
          assert.equal((await post("register", body)).status, 400);
        }
        assert.equal((await post("register", { ...example, name: "x".repeat(256 * 1024) })).status, 413);
        const users = async () =>
          (
            await storage.db.execute(
              sql`SELECT normalized_email, name, password_hash, verified_at FROM users`,
            )
          ).rows;
        assert.equal((await users()).length, 0);
        const catcher = `http://127.0.0.1:${process.env.MAILPIT_PORT}`;
        const seen = new Set();
        /** The link in the next verification email to `recipient` that this test has not read yet. */
        async function latestLink(recipient = "sam+crm@example.test") {
          for (let i = 0; i < 400; i++) {
            const { messages } = await (await fetch(`${catcher}/api/v1/messages`)).json();
            const found = messages.find((m) => !seen.has(m.ID) && m.Subject === "Verify your Folio CRM email" && m.To[0].Address === recipient);
            if (found) {
              seen.add(found.ID);
              const message = await (await fetch(`${catcher}/api/v1/message/${found.ID}`)).json();
              const link = message.Text.match(/http:\/\/[^\s]+/)[0];
              assert.equal(new URL(link).origin, web.origin);
              assert.ok(message.HTML.includes(`href="${link}"`), "both parts carry the link");
              return link;
            }
            await delay(50);
          }
          assert.fail(`No verification email reached ${recipient}`);
        }

        // Mail being away neither fails the sign-up nor loses the email: it arrives once mail is back. No session starts.
        await exec("docker", ["pause", mail.getId()]);
        try {
          assert.equal((await post("register", example)).status, 201);
          await delay(500);
        } finally {
          await exec("docker", ["unpause", mail.getId()]);
        }
        const firstLink = await latestLink();
        assert.equal((await post("register", { ...example, password: randomUUID() })).status, 409);

        const deniedLogin = await post("login", { email: example.email, password: example.password });
        assert.equal(deniedLogin.status, 401);
        const browser = await chromium.launch();
        try {
          const context = await browser.newContext({
            viewport: { width: 320, height: 680 },
            reducedMotion: "reduce",
          });
          const page = await context.newPage();
          await page.goto(web.origin);
          await checkAuthLayout(page, "entry");
          assert.equal(await page.getByRole("link", { name: "Sign in" }).getAttribute("href"), "/login");
          await page.getByRole("link", { name: "Create account" }).click();
          await page.getByRole("button", { name: "Create account", exact: true }).waitFor();
          await page.goto(`${web.origin}/verify`);
          await page.getByText("Open the complete verification link from your email.").waitFor();
          await checkAuthLayout(page, "verify");
          await page.getByRole("link", { name: "Go to registration" }).click();
          // A client-side navigation: measure the registration page, not the one it replaces.
          await page.waitForURL(`${web.origin}/register`);
          const submit = page.getByRole("button", { name: "Create account", exact: true });
          await submit.waitFor();
          await checkAuthLayout(page, "register");
          await page.setViewportSize({ width: 1774, height: 887 });
          // From 1024 px the form column is 37.5rem (600 px) and the brand panel takes the rest of the width.
          const brand = await page.locator(".auth-brand").boundingBox();
          assert.ok(brand && Math.abs(brand.width - (1774 - 600)) < 1, `brand panel ${brand?.width} px at 1774`);
          assert.ok(await submit.isVisible());
          await page.setViewportSize({ width: 320, height: 680 });
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
          await submit.click();
          await page.getByText("Enter your name.").waitFor();
          await page.getByLabel("Name", { exact: true }).fill(example.name);
          await page.getByLabel("Email", { exact: true }).fill(example.email.trim());
          const password = page.getByLabel("Password", { exact: true });
          const confirmation = page.getByLabel("Confirm password", { exact: true });
          const wrongPassword = randomUUID();
          await password.fill(wrongPassword);
          const toggle = page.getByRole("button", { name: "Show password", exact: true });
          await toggle.focus();
          await toggle.press("Space");
          assert.equal(await password.getAttribute("type"), "text");
          assert.equal(await confirmation.getAttribute("type"), "password");
          await page.getByRole("button", { name: "Hide password", exact: true }).press("Enter");
          assert.equal(await password.getAttribute("type"), "password");
          await confirmation.fill(randomUUID());
          await submit.click();
          await page.getByText("Passwords must match.").waitFor();
          assert.ok(await confirmation.evaluate(el => document.activeElement === el));
          await confirmation.fill(wrongPassword);
          await password.press("Enter");
          await page.getByText("Unable to register with these details.").waitFor();
          assert.equal(await page.getByLabel("Name", { exact: true }).inputValue(), example.name);
          await password.fill(example.password);
          await confirmation.fill(example.password);
          let release;
          const gate = new Promise((resolve) => {
            release = resolve;
          });
          await page.route("**/api/v1/auth/register", async (route) => {
            await gate;
            await route.continue();
          });
          await password.press("Enter");
          try {
            await page.getByText("Submitting registration…").waitFor();
            assert.ok(await page.getByRole("button", { name: "Creating account…" }).isDisabled());
          } finally {
            release();
          }
          await page.getByRole("heading", { level: 1, name: "Check your email" }).waitFor();
          // The address just typed, normalized as sent; a long address wraps instead of widening the page.
          await page.locator(".auth-recipient").getByText("sam+crm@example.test", { exact: true }).waitFor();
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

          const [user] = await users();
          assert.equal((await users()).length, 1);
          assert.equal(user.normalized_email, "sam+crm@example.test");
          assert.equal(user.name, "Zoë 李");
          assert.match(user.password_hash, /^\$argon2id\$/);
          assert.equal(user.verified_at, null);
          const tokenOf = (link) => new URLSearchParams(new URL(link).hash.slice(1)).get("token");
          const digest = (token) => createHash("sha256").update(token).digest("hex");
          const expired = tokenOf(await latestLink());
          // The newer email ended the first link, though nobody had used it.
          assert.equal((await post("verify", { token: tokenOf(firstLink) })).status, 400);
          assert.equal((await users())[0].verified_at, null);
          const expiredHash = digest(expired);
          const challenge = await storage.db.execute(
            sql`SELECT expires_at - created_at = interval '24 hours' AS valid FROM email_verification_tokens WHERE token_hash = ${expiredHash}`,
          );
          assert.deepEqual(challenge.rows, [{ valid: true }]);
          await storage.db.execute(
            sql`UPDATE email_verification_tokens SET created_at = now() - interval '2 days', expires_at = now() - interval '1 day' WHERE token_hash = ${expiredHash}`,
          );
          assert.equal((await post("verify", { token: expired })).status, 400);
          assert.equal((await users())[0].verified_at, null);
          assert.equal((await post("register", example)).status, 201);
          const link = await latestLink();
          await page.setViewportSize({ width: 1440, height: 900 });
          await page.goto(link);
          // Opening the link only shows the confirmation: the token is spent by the button, not by the visit
          // (mail scanners and link previews open links too).
          await page.getByRole("heading", { level: 1, name: "Verify your email address" }).waitFor();
          const unspent = await storage.db.execute(
            sql`SELECT count(*)::int AS count FROM email_verification_tokens WHERE consumed_at IS NOT NULL`,
          );
          assert.deepEqual(unspent.rows, [{ count: 0 }]);
          assert.equal((await users())[0].verified_at, null);
          await page.route("**/api/v1/auth/verify", route => route.abort("connectionreset"), { times: 1 });
          await page.getByRole("button", { name: "Verify email address" }).click();
          await page.getByRole("alert").getByText("Check your connection and try again.").waitFor();
          assert.equal((await users())[0].verified_at, null);
          await page.getByRole("button", { name: "Try again" }).click();
          await page.getByText("Your email is verified.").waitFor();
          assert.equal(new URL(page.url()).hash, "");
          await checkAuthLayout(page, "verified");
          await page.goto(link);
          await page.getByRole("button", { name: "Verify email address" }).click();
          await page.getByRole("heading", { level: 1, name: "This verification link can’t be used" }).waitFor();
          await page.getByText(/This verification link is invalid/).waitFor();
          await page.getByText("Links work once and expire after 24 hours. If you already verified your email, sign in.").waitFor();
          assert.equal(await page.getByRole("button", { name: "Try again" }).count(), 0);
          assert.equal(await page.getByRole("link", { name: "Sign in" }).getAttribute("href"), "/login");
          assert.equal(await page.getByRole("link", { name: "Get a new link" }).getAttribute("href"), "/register");
          assert.ok((await users())[0].verified_at);
          const consumed = await storage.db.execute(
            sql`SELECT count(*)::int AS count FROM email_verification_tokens WHERE consumed_at IS NOT NULL`,
          );
          assert.deepEqual(consumed.rows, [{ count: 1 }]);
          // Nothing but the email holds a link: the events name the account, and the tokens are hashes.
          const events = (await storage.db.execute(sql`SELECT count(*)::int AS count FROM outbox_events`)).rows[0];
          assert.equal(events.count, 0, "the application cannot read the events back");
          assert.equal((await post("register", example)).status, 409);
          const sessions = await storage.db.execute(sql`SELECT count(*)::int AS count FROM auth_sessions`);
          assert.deepEqual(sessions.rows, [{ count: 0 }]);
          await t.test("session contract, rotation, replay, logout and browser restoration", () =>
            checkSessions({ page, password: example.password, api, web, post, headers, storage }));
          const secondEmail = "second@example.test";
          const fresh = await post("register", {...example, email: secondEmail});
          assert.equal(fresh.status, 201);
          assert.deepEqual(await fresh.json(), {data: {status: "verification_required"}});
          const concurrentToken = tokenOf(await latestLink(secondEmail));
          const results = await Promise.all([
            post("verify", { token: concurrentToken }),
            post("verify", { token: concurrentToken }),
          ]);
          assert.deepEqual(results.map((r) => r.status).sort(), [200, 400]);
          await t.test("password recovery contracts, persistence, replay, rate limits and browser journey", () =>
            checkRecovery({ page, email: secondEmail, password: example.password, web, api, headers, post, storage, catcher }));
        } finally {
          await browser.close();
        }
        await exec("docker", ["pause", redis.getId()]);
        try {
          assert.equal((await post("forgot-password", {email: example.email})).status, 503);
          assert.equal((await post("reset-password", {})).status, 503);
          assert.equal((await post("login", { email: example.email, password: example.password })).status, 503);
          assert.equal((await post("register", example)).status, 503);
        } finally {
          await exec("docker", ["unpause", redis.getId()]);
        }
        let response;
        for (let i = 0; i < 21; i++) {
          response = await post("verify", { token: "invalid" });
          if (response.status === 429) break;
          assert.equal(response.status, 400);
        }
        assert.equal(response.status, 429);
        assert.ok(Number(response.headers.get("retry-after")) > 0);
      } finally {
        await web.close();
      }
    } finally {
      await worker?.close();
      await app.close();
      await storage.close();
    }
  } finally {
    await stack.down({ removeVolumes: true });
  }
});
