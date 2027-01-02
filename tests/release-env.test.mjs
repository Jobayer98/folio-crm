import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parseEnv } from "node:util";

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), "folio-release-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  for (const file of ["init-env.mjs", "compose.yaml", "compose.local.yaml", "compose.admin.yaml"]) {
    copyFileSync(new URL(`../infrastructure/release/${file}`, import.meta.url), join(cwd, file));
  }
  const path = join(cwd, ".env");
  // Keep the developer's Compose overrides and provider credentials out of the test.
  const allowed = ["PATH", "HOME", "USERPROFILE", "DOCKER_CONFIG", "PROGRAMFILES", "SYSTEMROOT", "TMP", "TEMP"];
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => allowed.includes(key.toUpperCase())));
  function init(...args) {
    return spawnSync(process.execPath, ["init-env.mjs", ...args], { cwd, env, encoding: "utf8" });
  }
  function render(overrides = {}) {
    return spawnSync("docker", ["compose", "config", "--format", "json"], { cwd, env: { ...env, ...overrides }, encoding: "utf8" });
  }
  return { init, render, path, settings: () => parseEnv(readFileSync(path, "utf8")) };
}

test("release environments have separate data, HTTPS origins and mail delivery", (t) => {
  const passwords = new Set();
  const keys = new Set();
  for (const environment of ["local", "staging", "production"]) {
    const { init, render, path, settings } = fixture(t);
    const local = environment === "local";
    const production = environment === "production";
    const domain = local ? "localhost" : `${environment}.example.test`;
    const result = init("--env", environment, ...(local ? [] : ["--domain", domain]));
    assert.equal(result.status, 0, result.stderr);
    if (process.platform !== "win32") assert.equal(statSync(path).mode & 0o077, 0);
    const { APP_DB_PASSWORD, SECRET_KEYS } = settings();
    passwords.add(APP_DB_PASSWORD);
    keys.add(SECRET_KEYS);
    assert.ok(!result.stdout.includes(APP_DB_PASSWORD) && !result.stdout.includes(SECRET_KEYS));
    if (production) {
      const missing = render();
      assert.notEqual(missing.status, 0);
      assert.match(missing.stderr, /SMTP_|MAIL_FROM_ADDRESS/);
    }
    const config = render({
      SMTP_HOST: "smtp.example.test", SMTP_PORT: "587",
      ...(!local && { OPERATOR_DB_PASSWORD: "test-only", ADMIN_ORIGIN: "https://admin.example.test", OPERATOR_BOOTSTRAP_EMAIL: "owner@example.test" }),
      ...(production && { SMTP_USER: "test", SMTP_PASSWORD: "test-only", MAIL_FROM_ADDRESS: "sender@example.test" }),
    });
    assert.equal(config.status, 0, config.error?.message ?? config.stderr);
    const { name, services, volumes } = JSON.parse(config.stdout);
    assert.equal(name, `folio-${environment}`);
    for (const volume of ["postgres-data", "redis-data", "blobs", "erasures"]) {
      assert.equal(volumes[volume].name, `${name}_${volume}`);
    }
    for (const service of [services.api, services.worker]) {
      assert.equal(service.environment.NODE_ENV, "production");
      assert.equal(service.environment.FLAG_ENVIRONMENT, environment === "staging" ? "staging" : "production");
      assert.equal(service.environment.WEB_ORIGIN, `https://${domain}`);
      assert.equal(service.environment.ADMIN_ORIGIN, local ? "" : "https://admin.example.test");
      assert.equal(service.environment.OPERATOR_DB_PASSWORD, local ? "" : "test-only");
      assert.equal(service.ports, undefined);
    }
    assert.equal(services.api.environment.OPERATOR_BOOTSTRAP_EMAIL, local ? "" : "owner@example.test");
    assert.equal(services.worker.environment.OPERATOR_BOOTSTRAP_EMAIL, undefined);
    assert.equal(services.caddy.environment.CADDY_TLS, local ? "tls internal" : "");
    assert.equal(services.worker.environment.SMTP_HOST, production ? "smtp.example.test" : "mailpit");
    assert.equal(services.worker.environment.SMTP_PORT, production ? "587" : "1025");
    assert.equal(Boolean(services.mailpit), !production);
    if (!production) assert.equal(services.mailpit.ports[0].host_ip, "127.0.0.1");
  }
  assert.equal(passwords.size, 3);
  assert.equal(keys.size, 3);
});

test("invalid environment and domain combinations write nothing", (t) => {
  const { init, path } = fixture(t);
  for (const args of [["other"], ["local", "--domain", "crm.example.test"], ["staging"], ["production"],
    ["staging", "--domain", "https://example.test"], ["local", "--https-port", "1e3"]]) {
    assert.equal(init("--env", ...args).status, 2);
    assert.equal(existsSync(path), false);
  }
});

test("original commands still work and re-running setup preserves existing settings", (t) => {
  const local = fixture(t);
  assert.equal(local.init("--https-port", "8443").status, 0);
  const before = local.settings();
  assert.equal(before.WEB_ORIGIN, "https://localhost:8443");
  assert.equal(local.init("--env", "staging", "--domain", "staging.example.test").status, 1);
  assert.ok(local.settings().SECRET_KEYS === before.SECRET_KEYS);
  const server = fixture(t);
  assert.equal(server.init("--domain", "crm.example.test").status, 0);
  assert.equal(server.settings().SMTP_HOST, "");
});

test("the platform admin site is off by default, and requires a password and domain but no proxy IP list", (t) => {
  const { init, render } = fixture(t);
  assert.equal(init("--env", "staging", "--domain", "crm.example.test").status, 0);
  const off = JSON.parse(render().stdout).services;
  assert.equal(off.admin, undefined);
  assert.equal(off.api.environment.TRUSTED_PROXIES, "172.29.10.10,172.29.10.11");

  const settings = {
    COMPOSE_FILE: "compose.yaml:compose.local.yaml:compose.admin.yaml", COMPOSE_PATH_SEPARATOR: ":",
    OPERATOR_DB_PASSWORD: "test-only", ADMIN_DOMAIN: "admin.example.test",
  };
  for (const name of ["OPERATOR_DB_PASSWORD", "ADMIN_DOMAIN"]) {
    const refused = render({ ...settings, [name]: "" });
    assert.notEqual(refused.status, 0, `${name} is required`);
    assert.match(refused.stderr, new RegExp(name));
  }

  const result = render(settings);
  assert.equal(result.status, 0, result.stderr);
  const { admin, api, worker, caddy } = JSON.parse(result.stdout).services;
  assert.equal(admin.ports, undefined);
  assert.equal(api.ports, undefined);
  assert.equal(admin.read_only, true);
  assert.deepEqual(admin.cap_drop, ["ALL"]);
  assert.equal(admin.environment.OPERATOR_API_URL, "http://api:3004");
  // It passes requests on and needs no secret.
  assert.ok(!JSON.stringify(admin.environment).includes("test-only"));
  assert.ok(api.environment.TRUSTED_PROXIES.split(",").includes(admin.networks.internal.ipv4_address));
  for (const service of [api, worker]) assert.equal(service.environment.ADMIN_ORIGIN, "https://admin.example.test");
  assert.equal(caddy.environment.ADMIN_ALLOWED_IPS, undefined);
  const proxy = readFileSync(new URL("../infrastructure/release/admin.caddy", import.meta.url), "utf8");
  assert.doesNotMatch(proxy, /remote_ip|ADMIN_ALLOWED_IPS/);
  assert.match(proxy, /reverse_proxy admin:3003/);
  assert.equal(api.ports, undefined);
  assert.ok(caddy.volumes.some(({ target }) => target === "/etc/caddy/sites/admin.caddy"));
  const port = JSON.parse(render({ ...settings, ADMIN_ORIGIN: "https://admin.example.test:8443" }).stdout).services;
  assert.equal(port.api.environment.ADMIN_ORIGIN, "https://admin.example.test:8443");
});
