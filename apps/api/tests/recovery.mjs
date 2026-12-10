import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { Redis } from "ioredis";
import { readRuntimeEnv } from "@folio/config/env";
import { sql } from "drizzle-orm";
import { contractCalls } from "./auth-contract.mjs";
import { checkAuthLayout } from "./auth-layout.mjs";

const digest = (text) => createHash("sha256").update(text).digest("hex");
const cookies = (response) =>
  response.headers
    .getSetCookie()
    .map((v) => v.split(";")[0])
    .join("; ");

export async function checkRecovery({ page, email, password, web, api, headers, post, storage, catcher }) {
  const redis = new Redis(readRuntimeEnv(process.env).redis);
  const forgot = "forgot-password";
  const reset = "reset-password";
  const call = contractCalls([forgot, reset], api, headers, post);
  const peer = "127.0.0.1";
  const ipKey = (action) => `auth:public:${action}:${peer}`;
  const accountKey = (action, value) => `auth:${action}:account:${digest(value)}`;
  const user = (await storage.db.execute(sql`select id from users where normalized_email=${email}`)).rows[0]
    .id;
  const resetAccount = accountKey("reset", user);
  const forgotAccount = accountKey("forgot", email);
  const listing = async () => (await (await fetch(`${catcher}/api/v1/messages`)).json()).messages;
  const delivered = new Set();
  async function nextLink() {
    for (let i = 0; i < 100; i++) {
      const mail = (await listing()).find(
        (m) =>
          !delivered.has(m.ID) && m.Subject === "Reset your Folio CRM password" && m.To[0].Address === email,
      );
      if (mail) {
        delivered.add(mail.ID);
        const message = await (await fetch(`${catcher}/api/v1/message/${mail.ID}`)).json();
        const link = new URL(message.Text.match(/http:\/\/[^\s]+/)[0]);
        assert.equal(link.origin, web.origin);
        assert.equal(link.pathname, "/reset-password");
        assert.equal(link.search, "");
        const token = new URLSearchParams(link.hash.slice(1)).get("token");
        assert.ok(/^[A-Za-z0-9_-]{43}$/.test(token));
        return { url: link.href, token };
      }
      await delay(50);
    }
    assert.fail("Local reset email was not delivered");
  }
  async function issue() {
    await call(forgot, 202, { email });
    return nextLink();
  }
  const newPassword = randomUUID();
  const unknownToken = randomBytes(32).toString("base64url");
  try {
    // Reset only named counters in this suite's disposable Redis.
    await redis.del(ipKey("login"), ipKey("refresh"), ipKey("forgot"), ipKey("reset"));
    await call(forgot, 403, { email }, "", { Origin: "https://other.example" });
    await call(reset, 403, { token: unknownToken, password }, "", { Cookie: "" });
    await call(forgot, 400, { email, role: "owner" }, "", {}, false);
    await call(reset, 400, { token: unknownToken, password: "short" }, "", {}, false);
    await call(reset, 400, { token: unknownToken, password });
    await call(forgot, 202, { email: "unknown@example.test" });
    const pending = "pending-reset@example.test";
    assert.equal((await post("register", { email: pending, name: "Pending", password })).status, 201);
    await call(forgot, 202, { email: pending });
    assert.equal(
      (await storage.db.execute(sql`select count(*)::int n from password_reset_tokens`)).rows[0].n,
      0,
    );

    const existing = [];
    for (let i = 0; i < 2; i++) {
      const response = await post("login", { email, password });
      assert.equal(response.status, 200);
      existing.push(cookies(response));
    }

    // An expired challenge and an outstanding sibling cannot survive a successful reset.
    const expired = await issue();
    const hash = digest(expired.token);
    const row = (
      await storage.db.execute(
        sql`select expires_at-created_at=interval '30 minutes' as ttl,consumed_at from password_reset_tokens where token_hash=${hash} and user_id=${user}`,
      )
    ).rows[0];
    assert.deepEqual(row, { ttl: true, consumed_at: null });
    await storage.db.execute(
      sql`update password_reset_tokens set created_at=now()-interval '2 hours',expires_at=now()-interval '1 hour' where token_hash=${hash}`,
    );
    await call(reset, 400, { token: expired.token, password: newPassword });
    const sibling = await issue();
    await redis.del(ipKey("forgot"));
    await page.goto(`${web.origin}/login`);
    await page.getByRole("link", { name: "Forgot password?" }).click();
    // A client-side navigation: measure the recovery page, not the sign-in page it replaces.
    await page.waitForURL(`${web.origin}/forgot-password`);
    await page.getByRole("button", { name: "Send reset link" }).waitFor();
    await checkAuthLayout(page, "forgot-password");
    await page.getByRole("button", { name: "Send reset link" }).click();
    await page.getByText("Enter a valid email address.").waitFor();
    await page.getByLabel("Email", { exact: true }).fill(email);
    await page.route("**/api/v1/auth/forgot-password", (route) => route.abort("connectionreset"), {
      times: 1,
    });
    await page.getByRole("button", { name: "Send reset link" }).click();
    await page.getByText("Check your connection and try again.").waitFor();
    await page.getByRole("button", { name: "Send reset link" }).click();
    await page.getByRole("heading", { name: "Check your inbox" }).waitFor();
    const link = await nextLink();
    await page.goto(`${web.origin}/reset-password`);
    await page.getByRole("link", { name: "Request a new link" }).waitFor();
    await page.goto(link.url);
    await page.getByLabel("New password", { exact: true }).waitFor();
    await checkAuthLayout(page, "reset-password");
    await page.getByLabel("New password", { exact: true }).fill(newPassword);
    await page.getByRole("button", { name: "Update password" }).click();
    await page.getByText("Passwords must match.").waitFor();
    await page.getByLabel("Confirm password", { exact: true }).fill(newPassword);
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    await page.route(
      "**/api/v1/auth/reset-password",
      async (route) => {
        await gate;
        await route.continue();
      },
      { times: 1 },
    );
    await page.getByRole("button", { name: "Update password" }).click();
    try {
      await page.getByRole("button", { name: "Updating…" }).waitFor();
      assert.ok(await page.getByRole("button", { name: "Updating…" }).isDisabled());
    } finally {
      release();
    }
    await page.getByRole("heading", { name: "Password updated" }).waitFor();
    assert.ok(!new URL(page.url()).hash);
    const active = (
      await storage.db.execute(
        sql`select count(*)::int n from auth_sessions where user_id=${user} and revoked_at is null`,
      )
    ).rows[0];
    assert.equal(active.n, 0);
    for (const jar of existing) {
      assert.equal((await fetch(`${api}me`, { headers: { Cookie: jar } })).status, 401);
      assert.equal((await post("refresh", {}, { Cookie: [headers.Cookie, jar].join("; ") })).status, 401);
    }
    assert.equal((await post("login", { email, password })).status, 401);
    const signedIn = await post("login", { email, password: newPassword });
    assert.equal(signedIn.status, 200);
    await redis.del(ipKey("reset"), resetAccount);
    await call(reset, 400, { token: sibling.token, password });
    await page.goto(link.url);
    await page.getByLabel("New password", { exact: true }).fill(password);
    await page.getByLabel("Confirm password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Update password" }).click();
    await page.getByText("This reset link is invalid, expired, or already used.").waitFor();

    const raceLink = await issue();
    const raceBody = { token: raceLink.token, password: randomUUID() };
    const [a, b, rotation] = await Promise.all([
      call(reset, [204, 400], raceBody),
      call(reset, [204, 400], raceBody),
      post("refresh", {}, { Cookie: [headers.Cookie, cookies(signedIn)].join("; ") }),
    ]);
    assert.deepEqual([a.status, b.status].sort(), [204, 400]);
    assert.ok([200, 401].includes(rotation.status));
    assert.equal(
      (
        await storage.db.execute(
          sql`select count(*)::int n from auth_sessions where user_id=${user} and revoked_at is null`,
        )
      ).rows[0].n,
      0,
    );
    assert.equal((await post("login", { email, password: raceBody.password })).status, 200);

    // Isolate each limiter and exercise the sixth real request.
    for (const [route, action, account, body, allowed] of [
      [forgot, "forgot", accountKey("forgot", "limit@example.test"), { email: "limit@example.test" }, 202],
      [reset, "reset", resetAccount, raceBody, 400],
    ]) {
      const ip = ipKey(action);
      await redis.del(ip, account);
      for (let i = 0; i < 5; i++) await call(route, allowed, body);
      assert.ok((await redis.ttl(account)) > 3500);
      await redis.del(ip);
      const accountDenied = await call(route, 429, body);
      // Retry-After is the remaining window, not the full window (Platform §5, Identity gap I-4).
      const retryAfter = Number(accountDenied.headers.get("retry-after"));
      assert.ok(retryAfter > 3500 && retryAfter <= 3600, `Retry-After ${retryAfter}`);
      await redis.del(account);
      await redis.set(ip, 5, "EX", 3600);
      await call(route, 429, body);
      await redis.del(ip, account);
    }
    assert.ok(await redis.exists(forgotAccount));
  } finally {
    redis.disconnect();
  }
}
