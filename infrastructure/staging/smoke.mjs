#!/usr/bin/env node
// Staging smoke tests (deployment §4 step 7, M03-C05). Node 22, no dependencies:
//   SMOKE_EMAIL=... SMOKE_PASSWORD=... node infrastructure/staging/smoke.mjs https://staging-f.jocode.live
// Without SMOKE_EMAIL and SMOKE_PASSWORD only the public checks run (and the run says so). For a local rehearsal
// with Caddy's internal CA, pass the CA with NODE_EXTRA_CA_CERTS; certificate checks are never disabled.
// Prints one line per check and never prints cookies, tokens or passwords. Exit 0 when every check passes.
// Record checks ("create and archive a test record") join when the first CRM records ship in M04.

const base = new URL(process.argv[2] ?? "");
if (base.protocol !== "https:" || base.pathname !== "/") {
  console.error("Usage: node smoke.mjs https://<host>");
  process.exit(2);
}
const origin = base.origin;
const cookies = new Map();
let failures = 0;

function check(name, ok, detail = "") {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${!ok && detail ? ` (${detail})` : ""}`);
  if (!ok) failures += 1;
  return ok;
}

async function request(path, { method = "GET", body, csrf, headers = {} } = {}) {
  const all = { ...headers };
  if (cookies.size) all.Cookie = [...cookies].map(([name, value]) => `${name}=${value}`).join("; ");
  if (method !== "GET") {
    all.Origin = origin;
    all["Content-Type"] = "application/json";
    if (csrf) all["X-CSRF-Token"] = csrf;
  }
  const response = await fetch(new URL(path, origin), {
    method,
    headers: all,
    redirect: "manual",
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  for (const line of response.headers.getSetCookie()) {
    const [pair] = line.split(";");
    const at = pair.indexOf("=");
    const name = pair.slice(0, at).trim();
    const value = pair.slice(at + 1).trim();
    if (value) cookies.set(name, value);
    else cookies.delete(name);
  }
  const text = await response.text();
  let json;
  try {
    json = text ? JSON.parse(text) : undefined;
  } catch {
    json = undefined;
  }
  return { status: response.status, headers: response.headers, json };
}

async function publicChecks() {
  for (const probe of ["live", "ready"]) {
    const res = await request(`/api/v1/health/${probe}`);
    check(`health ${probe} is 200`, res.status === 200 && res.json?.data?.status === "ok", `status ${res.status}`);
  }
  const page = await request("/login");
  check("sign-in page is 200", page.status === 200, `status ${page.status}`);
  check("nosniff header", page.headers.get("x-content-type-options") === "nosniff");
  check("framing refused by CSP", (page.headers.get("content-security-policy") ?? "").includes("frame-ancestors 'none'"));
  check("no X-Powered-By or Server header", !page.headers.has("x-powered-by") && !page.headers.has("server"));
  const docs = await request("/api/docs-json");
  check("Swagger is not served", docs.status === 404, `status ${docs.status}`);
  const me = await request("/api/v1/auth/me");
  check("signed-out identity is 401", me.status === 401, `status ${me.status}`);
  check("request IDs are returned", /^[0-9a-f-]{36}$/.test(me.headers.get("x-request-id") ?? ""));
}

async function signedInChecks(email, password) {
  const csrf = await request("/api/v1/auth/csrf");
  const token = csrf.json?.data?.token;
  if (!check("CSRF token issued with a __Host- cookie", csrf.status === 200 && typeof token === "string" && cookies.has("__Host-folio_csrf"))) return;
  const forged = await request("/api/v1/auth/login", { method: "POST", body: { email, password }, csrf: "x".repeat(43) });
  check("sign-in with a wrong CSRF token is 403", forged.status === 403, `status ${forged.status}`);
  const login = await request("/api/v1/auth/login", { method: "POST", body: { email, password }, csrf: token });
  if (!check("smoke account signs in", login.status === 200, `status ${login.status}`)) return;

  const list = await request("/api/v1/workspaces");
  check("workspace list is 200", list.status === 200, `status ${list.status}`);
  let workspace = list.json?.data?.find((w) => w.name === "Smoke test");
  if (!workspace) {
    // Idempotent: a retried first run returns the same workspace (Platform §4).
    const fresh = (await request("/api/v1/auth/csrf")).json?.data?.token;
    const created = await request("/api/v1/workspaces", {
      method: "POST",
      csrf: fresh,
      headers: { "Idempotency-Key": "smoke-test-workspace" },
      body: { name: "Smoke test", currency: "USD", timezone: "Asia/Singapore" },
    });
    check("smoke workspace created", created.status === 201, `status ${created.status}`);
    workspace = created.json?.data;
  }
  if (!check("smoke workspace available", typeof workspace?.id === "string")) return;
  const scoped = `/api/v1/workspaces/${workspace.id}`;
  const settings = await request(scoped);
  check("workspace settings open", settings.status === 200 && settings.json?.data?.name === "Smoke test", `status ${settings.status}`);
  const me = await request(`${scoped}/me`);
  check("membership is Owner", me.status === 200 && me.json?.data?.role === "OWNER", `status ${me.status}`);
  const members = await request(`${scoped}/memberships`);
  check("member list is 200", members.status === 200 && Array.isArray(members.json?.data), `status ${members.status}`);
  const teams = await request(`${scoped}/teams`);
  check("team list is 200", teams.status === 200 && Array.isArray(teams.json?.data), `status ${teams.status}`);
  const hidden = await request("/api/v1/workspaces/00000000-0000-4000-8000-000000000000");
  check("unknown workspace is 404", hidden.status === 404, `status ${hidden.status}`);

  const logoutToken = (await request("/api/v1/auth/csrf")).json?.data?.token;
  const logout = await request("/api/v1/auth/logout", { method: "POST", csrf: logoutToken, body: {} });
  check("sign-out succeeds", logout.status >= 200 && logout.status < 300, `status ${logout.status}`);
  const after = await request("/api/v1/auth/me");
  check("session ended after sign-out", after.status === 401, `status ${after.status}`);
}

try {
  await publicChecks();
  const { SMOKE_EMAIL: email, SMOKE_PASSWORD: password } = process.env;
  if (email && password) await signedInChecks(email, password);
  else console.log("skip signed-in checks: SMOKE_EMAIL and SMOKE_PASSWORD are not set");
} catch (error) {
  check("smoke run completed", false, error instanceof Error ? error.name : "error");
}
console.log(failures ? `${failures} check(s) failed` : "all smoke checks passed");
process.exit(failures ? 1 : 0);
