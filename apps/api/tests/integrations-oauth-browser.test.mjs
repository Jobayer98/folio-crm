import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { Inject, Injectable, Module } from "@nestjs/common";
import { chromium } from "playwright";
import { ApiModule, createApp } from "../dist/app.js";
import { IntegrationsModule } from "../dist/integrations/module.js";
import { IntegrationProviders } from "../dist/integrations/registry.js";
import { startStack } from "./stack.mjs";
import { hasFocus } from "./ui-ready.mjs";
import { startWeb } from "./web-server.mjs";
import { freePort } from "./free-port.mjs";

const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });

// A provider that exists only in this test. The browser's visit to its consent page is answered by the test, which
// sends the member straight back with the code the test chooses.
let nextCode = "acct-777";
const adapter = {
  authorizer: {
    pkce: true,
    authorizationUrl({ state, codeChallenge, redirectUri }) {
      const url = new URL("https://auth.fake.test/authorize");
      url.search = new URLSearchParams({ state, code_challenge: codeChallenge, redirect_uri: redirectUri }).toString();
      return url;
    },
    async exchange({ code }) {
      this.code = code;
      return { accessToken: "access", refreshToken: "refresh", expiresAt: new Date(Date.now() + 3_600_000), scopes: ["pages.read"] };
    },
    async revoke() {},
    async account() {
      return { id: adapter.authorizer.code.replace(/^acct-/, ""), name: "Northwind Ads" };
    },
  },
};
class TestProvider {
  constructor(providers) {
    this.providers = providers;
  }
  onModuleInit() {
    this.providers.register(
      {
        code: "fakebook",
        name: "Fakebook Lead Ads",
        category: "LEAD_SOURCE",
        authKind: "OAUTH2",
        intake: "NONE",
        capabilities: [],
        allowedHosts: ["auth.fake.test"],
        scopes: ["pages.read"],
        appConfig: ["FAKE_APP_ID"],
        ceilingByCapability: { "lead-source": ["leads.create", "leads.assign"] },
        verification: { notePath: "apps/api/tests/integrations-oauth-browser.test.mjs", verifiedOn: "2026-12-22" },
      },
      adapter,
    );
  }
}
Injectable()(TestProvider);
Inject(IntegrationProviders)(TestProvider, undefined, 0);
class TestRoot {}
Module({ imports: [ApiModule, IntegrationsModule], providers: [TestProvider] })(TestRoot);

// TC-INT-009 (OAuth part) AC-INT-004, AC-INT-008, AC-INT-014 in Chromium: connect through the provider, the return
// errors, reauthorize and disconnect, at 1440 px and 390 px.
test("TC-INT-009 connecting, reauthorizing and disconnecting in Chromium", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_oauth_ui_test");
  process.env.SECRET_KEYS = `1:${randomBytes(32).toString("base64")}`;
  process.env.SECRET_KEY_CURRENT = "1";
  process.env.FAKE_APP_ID = "fake-app";
  const app = await createApp(TestRoot);
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const owner = await user("Sam Lee");
  const rep = await user("Rae Rep");
  const ws = await workspace("Northwind Studio", [{ user: owner, role: "OWNER" }, { user: rep, role: "REP" }]);

  const web = await startWeb(new URL(await app.getUrl()).port);
  cleanup.push(() => web.close());
  process.env.WEB_ORIGIN = web.origin;
  const browser = await chromium.launch();
  cleanup.push(() => browser.close());
  const errors = [];
  async function open(who, width = 1440) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: "en-GB", reducedMotion: "reduce" });
    await context.addCookies([{ name: "folio_access", value: who.cookie.split("=")[1], url: web.origin, httpOnly: true, sameSite: "Lax" }]);
    // The provider's consent page: approve at once and go back to Folio's fixed return address.
    await context.route("https://auth.fake.test/**", (route) => {
      const asked = new URL(route.request().url());
      const back = new URL(asked.searchParams.get("redirect_uri"));
      back.search = new URLSearchParams(nextCode ? { state: asked.searchParams.get("state"), code: nextCode } : { state: asked.searchParams.get("state"), error: "access_denied" }).toString();
      return route.fulfill({ status: 302, headers: { Location: back.toString() } });
    });
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    return page;
  }
  const snap = async (page, name) => {
    if (shots) await page.screenshot({ path: join(shots, `${name}.png`), fullPage: true });
  };
  const list = `${web.origin}/w/${ws.id}/settings/integrations`;
  const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

  let connectionUrl;
  await t.test("AC-INT-004 an Owner connects the provider and lands on the new connection", async () => {
    const page = await open(owner);
    await page.goto(list);
    const row = page.getByRole("table", { name: "Providers" }).getByRole("row", { name: /Fakebook Lead Ads/ });
    await row.waitFor();
    assert.match(await row.textContent(), /Not connected/);
    await row.getByRole("button", { name: "Connect Fakebook Lead Ads" }).click();
    await page.waitForURL(new RegExp(`${list}/[0-9a-f-]{36}$`));
    connectionUrl = page.url();
    await page.getByRole("heading", { name: /Northwind Ads/ }).waitFor();
    const details = await page.getByRole("region", { name: "Details" }).textContent();
    for (const expected of ["Fakebook Lead Ads", "Northwind Ads", "pages.read", "Create leads and assign them to a member"]) assert.ok(details.includes(expected), expected);
    await page.getByRole("button", { name: "Reauthorize" }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Rotate secret" }).count(), 0, "no secret for an OAuth connection");
    await snap(page, "oauth-connected");
    await page.context().close();
  });

  await t.test("a refused consent or a taken account returns to the list with a plain message", async () => {
    nextCode = null;
    const page = await open(owner);
    await page.goto(list);
    await page.getByRole("button", { name: "Connect Fakebook Lead Ads" }).click();
    await page.waitForURL(`${list}?error=OAUTH_DENIED`);
    const alert = page.getByRole("alert").filter({ hasText: "Not connected" });
    await alert.waitFor();
    assert.match(await alert.textContent(), /Access was not granted at the provider/);
    await snap(page, "oauth-denied");
    await alert.getByRole("button", { name: "Dismiss" }).click();
    await page.waitForURL(list);
    assert.equal(await page.getByRole("alert").filter({ hasText: "Not connected" }).count(), 0);

    nextCode = "acct-777";
    await page.getByRole("button", { name: "Connect Fakebook Lead Ads" }).click();
    await page.waitForURL(`${list}?error=EXTERNAL_ACCOUNT_IN_USE`);
    await page.getByText("That account is already connected, here or in another workspace.", { exact: false }).waitFor();
    // An unknown code shows nothing rather than a raw code.
    await page.goto(`${list}?error=SOMETHING_ELSE`);
    await page.getByRole("table", { name: "Providers" }).waitFor();
    assert.equal(await page.getByRole("alert").filter({ hasText: "Not connected" }).count(), 0);
    await page.context().close();
  });

  await t.test("a Rep has no Connect button and no page", async () => {
    const page = await open(rep);
    await page.goto(list);
    await page.getByRole("heading", { name: "Page not found" }).waitFor();
    await page.context().close();
  });

  await t.test("AC-INT-014 a connection that needs reauthorizing is restored from its page", async () => {
    const id = connectionUrl.split("/").at(-1);
    await admin.query("update integration_connections set status = 'NEEDS_REAUTH', status_reason = 'REFRESH_REFUSED', version = version + 1 where id = $1", [id]);
    const page = await open(owner, 390);
    await page.goto(connectionUrl);
    await page.getByText("The provider stopped accepting Folio's access. Reauthorize to resume.").waitFor();
    assert.ok(await fits(page), "no sideways scroll at 390 px");
    await snap(page, "oauth-needs-reauth-390");
    await page.getByRole("button", { name: "Reauthorize" }).click();
    await page.waitForURL(connectionUrl);
    await page.getByRole("heading", { name: /Northwind Ads/ }).getByText("Active").waitFor();
    await page.context().close();
  });

  await t.test("AC-INT-008 disconnecting names the effect first and then shows the connection disconnected", async () => {
    const page = await open(owner);
    await page.goto(connectionUrl);
    await page.getByRole("button", { name: "Disconnect" }).click();
    const dialog = page.getByRole("alertdialog", { name: "Disconnect Northwind Ads?" });
    await dialog.waitFor();
    assert.match(await dialog.textContent(), /access at the provider is revoked[\s\S]*Leads it already created stay/);
    // Cancel is the safe default.
    assert.equal(await hasFocus(page.getByText("Cancel", { exact: true })), true);
    await snap(page, "oauth-disconnect-dialog");
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    await page.getByRole("button", { name: "Disconnect" }).click();
    await dialog.getByRole("button", { name: "Disconnect" }).click();
    await page.getByText("Northwind Ads was disconnected").waitFor();
    await page.getByRole("heading", { name: /Northwind Ads/ }).getByText("Disconnected").waitFor();
    await page.getByText(/Nothing is received, and its tokens were removed/).waitFor();
    assert.equal(await page.getByRole("button", { name: "Reauthorize" }).count(), 0);
    assert.equal(await page.getByRole("button", { name: "Disconnect" }).count(), 0);
    await page.goto(`${web.origin}/w/${ws.id}/settings/audit`);
    await page.getByText("Disconnected a connection").first().waitFor();
    await page.context().close();
  });

  await t.test("no page errors", () => {
    assert.deepEqual(errors, []);
  });
});
