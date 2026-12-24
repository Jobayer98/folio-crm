import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { startStack } from "./stack.mjs";
import { startWeb } from "./web-server.mjs";
import { freePort } from "./free-port.mjs";

// The web app's response headers, and that its own pages work under the script policy while foreign scripts do not.
test("Security headers and the script policy in the browser", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_security_browser");
  const owner = await user("Olive Owner");
  const ws = await workspace("Alpha", [{ user: owner, role: "OWNER" }]);
  const { rows: [lead] } = await admin.query(
    "insert into leads (workspace_id, first_name, last_name, email, source, owner_membership_id) values ($1, $2, 'Test', 'x@example.test', 'REFERRAL', $3) returning id",
    [ws.id, "<img src=x onerror=window.hacked=1>", ws.memberships[0]],
  );
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const web = await startWeb(new URL(await app.getUrl()).port);
  cleanup.push(() => web.close());
  process.env.WEB_ORIGIN = web.origin;

  await t.test("every page answers with the policy and the fixed headers, and a new nonce each time", async () => {
    const nonces = new Set();
    for (const path of ["/", "/login", "/register", "/verify", "/workspaces", `/w/${ws.id}/leads`, "/nothing/here", "/login"]) {
      const res = await fetch(`${web.origin}${path}`, { redirect: "manual" });
      const policy = res.headers.get("content-security-policy") ?? "";
      const nonce = /script-src 'self' 'nonce-([A-Za-z0-9+/=]{20,})' 'strict-dynamic'(;|$)/.exec(policy)?.[1];
      assert.ok(nonce, `${path}: ${policy}`);
      for (const rule of ["default-src 'self'", "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'", "connect-src 'self'"]) {
        assert.ok(policy.includes(rule), `${path} ${rule}`);
      }
      assert.ok(!/script-src[^;]*unsafe/.test(policy), path);
      nonces.add(nonce);
      const html = await res.text();
      for (const [tag] of html.matchAll(/<script\b[^>]*>/g)) assert.ok(tag.includes(`nonce="${nonce}"`), `${path}: ${tag}`);
      assert.equal(res.headers.get("x-content-type-options"), "nosniff", path);
      assert.equal(res.headers.get("referrer-policy"), "strict-origin-when-cross-origin", path);
      assert.equal(res.headers.get("cross-origin-opener-policy"), "same-origin", path);
      assert.match(res.headers.get("permissions-policy") ?? "", /camera=\(\)/, path);
      assert.equal(res.headers.get("x-powered-by"), null, path);
    }
    assert.equal(nonces.size, 8, "no nonce is used twice");
  });

  await t.test("API answers are not cached and not sniffed", async () => {
    const res = await fetch(`${web.origin}/api/v1/workspaces`);
    assert.equal(res.status, 401);
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.match(res.headers.get("x-content-type-options") ?? "", /^nosniff/);
  });

  const browser = await chromium.launch();
  cleanup.push(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await context.addCookies([{ name: "folio_access", value: owner.cookie.split("=")[1], url: web.origin }]);
  const page = await context.newPage();
  const blocked = [];
  page.on("console", (m) => /Content Security Policy/i.test(m.text()) && blocked.push(m.text()));
  page.on("pageerror", (e) => blocked.push(String(e)));

  await t.test("the app's pages, overlays and navigation work without one refusal", async () => {
    const home = `${web.origin}/w/${ws.id}`;
    for (const path of ["", "/dashboard", "/reports", "/deals", "/settings/audit", "/leads"]) {
      await page.goto(home + path);
      await page.locator("main h1, main h2").first().waitFor();
    }
    await page.getByRole("button", { name: "New lead" }).first().click();
    await page.getByRole("dialog").waitFor();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "detached" });
    await page.getByRole("link", { name: "My tasks", exact: true }).first().click();
    await page.waitForURL(/\/tasks/);
    assert.deepEqual(blocked, []);
  });

  await t.test("markup in a record's name is text, and an injected inline script does not run", async () => {
    await page.goto(`${web.origin}/w/${ws.id}/leads/${lead.id}`);
    await page.getByRole("heading", { name: /<img src=x/ }).waitFor();
    await page.evaluate(() => {
      const holder = document.createElement("div");
      holder.innerHTML = "<img src='/missing.png' onerror='window.hacked=2'>";
      document.body.append(holder);
      const far = document.createElement("a");
      far.setAttribute("href", "javascript:window.hacked=3");
      document.body.append(far);
      far.click();
    });
    await page.waitForTimeout(500);
    assert.equal(await page.evaluate(() => window.hacked), undefined);
    assert.ok(blocked.length >= 1, "the browser reported the refusal");
  });
});
