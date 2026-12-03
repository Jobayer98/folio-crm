import assert from "node:assert/strict";
import { checkAuthLayout } from "./auth-layout.mjs";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import requestValidation from "openapi-request-validator";
import responseValidation from "openapi-response-validator";
import { Redis } from "ioredis";
import { readRuntimeEnv } from "@folio/config/env";
import { sql } from "drizzle-orm";

const bundle = JSON.parse(
  readFileSync(new URL("../../../docs/openapi/generated/openapi.json", import.meta.url), "utf8"),
);
function resolve(node) {
  if (Array.isArray(node)) return node.map(resolve);
  if (!node || typeof node !== "object") return node;
  if (node.$ref)
    return resolve(
      node.$ref
        .slice(2)
        .split("/")
        .reduce((value, key) => value[key], bundle),
    );
  return Object.fromEntries(Object.entries(node).map(([key, value]) => [key, resolve(value)]));
}
export async function checkSessions({ page, password, api, web, post, headers, storage }) {
  const email = "sam+crm@example.test";
  const credentials = { email, password };
  const specs = new Map();
  for (const route of ["login", "refresh", "logout", "me"]) {
    const op = resolve(bundle.paths[`/api/v1/auth/${route}`][route === "me" ? "get" : "post"]);
    specs.set(route, {
      op,
      request: new requestValidation.default(op),
      response: new responseValidation.default(op),
    });
  }
  assert.ok(specs.get("me").response.validateResponse(200, { data: {} }));
  async function call(route, status, body, jar = "", extra = {}, valid = true) {
    const config = specs.get(route);
    const requestHeaders = {
      ...headers,
      Cookie: [headers.Cookie, jar].filter(Boolean).join("; "),
      ...extra,
    };
    const requestError = config.request.validateRequest({
      body,
      headers: Object.fromEntries(Object.entries(requestHeaders).map(([k, v]) => [k.toLowerCase(), v])),
      query: {},
      params: {},
    });
    assert.equal(!requestError, valid, `request contract for ${route}`);
    const res =
      route === "me"
        ? await fetch(api + route, { headers: requestHeaders })
        : await post(route, body, requestHeaders);
    assert.equal(res.status, status, route);
    const spec = config.op.responses[status];
    assert.ok(spec);
    assert.equal(res.headers.get("cache-control"), "no-store");
    for (const name of Object.keys(spec.headers ?? {})) assert.ok(res.headers.has(name), name);
    if (spec.content) {
      assert.ok(spec.content[res.headers.get("content-type").split(";")[0]]);
      assert.equal(config.response.validateResponse(status, await res.clone().json()), undefined);
    } else assert.equal(await res.text(), "");
    return res;
  }
  const cookies = (res) =>
    res.headers
      .getSetCookie()
      .map((v) => v.split(";")[0])
      .join("; ");
  await call("me", 401);
  await call("login", 403, credentials, "", {
    Origin: "https://other.example",
  });
  await call("login", 400, { ...credentials, role: "owner" }, "", {}, false);
  await call("login", 401, { ...credentials, password: randomUUID() });
  await call("refresh", 401, {});
  await call("logout", 401, {});
  const first = await call("login", 200, credentials);
  const old = cookies(first);
  for (const value of first.headers.getSetCookie()) {
    assert.ok(/HttpOnly/i.test(value) && /SameSite=Lax/i.test(value) && /Path=\//i.test(value));
  }
  const me = await (await call("me", 200, undefined, old)).json();
  assert.equal(me.data.email, email);
  assert.deepEqual(Object.keys(me.data).sort(), ["email", "id", "name"]);
  const oldRefresh = first.headers
    .getSetCookie()
    .find((v) => v.startsWith("folio_refresh="))
    .split(";")[0]
    .slice("folio_refresh=".length);
  const refreshHash = createHash("sha256").update(oldRefresh).digest("hex");
  const state = await storage.db.execute(
    sql`select family_id, expires_at-created_at = interval '30 days' as lifetime from auth_sessions where refresh_hash=${refreshHash}`,
  );
  assert.equal(state.rows[0].lifetime, true);
  const family = state.rows[0].family_id;
  await call("refresh", 403, {}, old, { Cookie: old });
  await call("logout", 403, {}, old, { Origin: "http://other.example" });
  await call("refresh", 400, { family }, old, {}, false);
  await storage.db.execute(
    sql`update auth_sessions set created_at=now()-interval '16 minutes' where family_id=${family}`,
  );
  await call("me", 401, undefined, old);
  const fresh = cookies(await call("refresh", 200, {}, old));
  await call("me", 200, undefined, fresh);
  const rotated = await storage.db.execute(
    sql`select count(distinct expires_at)::int as expiries, count(replaced_by)::int as links from auth_sessions where family_id=${family}`,
  );
  assert.deepEqual(rotated.rows, [{ expiries: 1, links: 1 }]);
  const race = await Promise.all([
    post("refresh", {}, { Cookie: `${headers.Cookie}; ${fresh}` }),
    post("refresh", {}, { Cookie: `${headers.Cookie}; ${fresh}` }),
  ]);
  assert.deepEqual(race.map((r) => r.status).sort(), [200, 401]);
  const winning = cookies(race.find((r) => r.ok));
  await call("me", 401, undefined, winning);
  await call("refresh", 401, {}, winning);
  const active = await storage.db.execute(
    sql`select count(*)::int as n from auth_sessions where family_id=${family} and revoked_at is null`,
  );
  assert.deepEqual(active.rows, [{ n: 0 }]);
  const other = cookies(await call("login", 200, credentials));
  await call("refresh", 401, {}, old);
  await call("me", 200, undefined, other);
  const logout = await call("logout", 204, {}, other);
  assert.equal(logout.headers.getSetCookie().filter((v) => v.includes("1970")).length, 2);
  await call("me", 401, undefined, other);
  const expired = cookies(await call("login", 200, credentials));
  await storage.db.execute(
    sql`update auth_sessions set created_at=now()-interval '31 days',expires_at=now()-interval '1 day' where revoked_at is null`,
  );
  await call("refresh", 401, {}, expired);

  await page.setViewportSize({ width: 320, height: 680 });
  await page.goto(`${web.origin}/login`);
  await checkAuthLayout(page, "login");
  await page.setViewportSize({ width: 1828, height: 860 });
  const brand = await page.locator(".auth-brand").boundingBox();
  assert.ok(brand && Math.abs(brand.width / 1828 - 0.436) < 0.01);
  await page.setViewportSize({ width: 320, height: 680 });
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(randomUUID());
  await page.getByRole("button", { name: "Login" }).click();
  await page.getByRole("alert").getByText("Unable to authenticate with these credentials.").waitFor();
  await page.getByLabel("Password", { exact: true }).fill(password);
  let releaseLogin;
  const gate = new Promise(resolve => { releaseLogin = resolve; });
  await page.route("**/api/v1/auth/login", async route => { await gate; await route.continue(); }, {times:1});
  await page.getByLabel("Password", { exact: true }).press("Enter");
  try {
    const submitting = page.getByRole("button", { name: /^Signing in/ });
    await submitting.waitFor();
    assert.ok(await submitting.isDisabled());
  } finally { releaseLogin(); }
  await page.getByText(/Signed in as/).waitFor();
  const context = page.context();
  await context.clearCookies({ name: "folio_access" });
  const tab = await context.newPage();
  try {
    await Promise.all([page.reload(), tab.goto(`${web.origin}/login`)]);
    await Promise.all([page, tab].map((p) => p.getByText(/Signed in as/).waitFor()));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await tab.getByRole("button", { name: "Sign out" }).click();
    await Promise.all(
      [page, tab].map((p) => p.getByRole("button", { name: "Login", exact: true }).waitFor()),
    );
  } finally {
    await tab.close();
  }
  // This API and its Redis namespace are isolated by the disposable compose project.
  const redis = new Redis(readRuntimeEnv(process.env).redis);
  try {
    const accountKey = `auth:account:${createHash("sha256").update(email).digest("hex")}`;
    assert.ok(Number(await redis.get(accountKey)) > 0);
    await redis.set(accountKey, 10, "EX", 900);
    await call("login", 429, credentials);
    await redis.del(accountKey);

    process.env.WEB_ORIGIN = "https://folio.example.test";
    try {
      const csrf = await fetch(`${api}csrf`);
      const secure = await call("login", 200, credentials, "", {
        Origin: process.env.WEB_ORIGIN,
        Cookie: csrf.headers.getSetCookie()[0].split(";")[0],
        "X-CSRF-Token": (await csrf.json()).data.token,
      });
      assert.ok(secure.headers.getSetCookie().every(v => v.startsWith("__Host-") && /; Secure/i.test(v)));
      await redis.set(`auth:identity:${me.data.id}`, 120, "EX", 60);
      await call("me", 429, undefined, cookies(secure));
    } finally { process.env.WEB_ORIGIN = web.origin; }
  } finally { redis.disconnect(); }
  let limited;
  for (let i = 0; i < 11; i++) {
    limited = await post("login", {
      email: `${randomUUID()}@example.test`,
      password,
    });
    if (limited.status === 429) break;
    assert.equal(limited.status, 401);
  }
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get("retry-after")) > 0);
}
