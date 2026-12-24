import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { startWorker } from "../dist/worker.js";
import { choose } from "./combobox.mjs";
import { startStack } from "./stack.mjs";
import { startWeb } from "./web-server.mjs";
import { freePort } from "./free-port.mjs";

// One business from sign-up to its first won deal, through the pages only: web, API, worker and real (caught) emails.
test("From sign-up to a won deal, with two people", async (t) => {
  process.env.WORKER_HEALTH_PORT = "0";
  const { admin, mail, cleanup } = await startStack(t, "folio_journey_browser", { mail: true });
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const web = await startWeb(new URL(await app.getUrl()).port);
  cleanup.push(() => web.close());
  process.env.WEB_ORIGIN = web.origin;
  const worker = await startWorker({ relayIntervalMs: 100 });
  cleanup.push(() => worker.close());
  const browser = await chromium.launch();
  cleanup.push(() => browser.close());
  const errors = [];
  const person = async () => {
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "en-GB", reducedMotion: "reduce" })).newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => /Content Security Policy/i.test(message.text()) && errors.push(message.text()));
    return page;
  };
  const email = async (to, subject) => {
    for (let i = 0; i < 300; i += 1) {
      const found = (await mail.messages(to)).find((m) => subject.test(m.Subject));
      if (found) return found;
      await delay(100);
    }
    throw new Error(`No email to ${to}: ${subject}`);
  };
  const linkIn = (message, path) => {
    const link = message.Text.split(/\s/).find((word) => word.startsWith(`${web.origin}${path}`));
    assert.ok(link, message.Text);
    return link;
  };
  const password = "correct horse battery";
  const signUp = async (page, name, address) => {
    await page.goto(`${web.origin}/register`);
    await page.getByLabel("Full name", { exact: true }).fill(name);
    await page.getByLabel("Work email", { exact: true }).fill(address);
    await page.locator("#password").fill(password);
    await page.getByRole("button", { name: "Create account", exact: true }).click();
    await page.goto(linkIn(await email(address, /^Verify/), "/verify#token="));
    await page.getByRole("button", { name: "Verify email address" }).click();
    await page.getByText(/verified/i).first().waitFor();
    await page.goto(`${web.origin}/login`);
    await page.getByLabel("Work email", { exact: true }).fill(address);
    await page.locator("#password").fill(password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.waitForURL((url) => !url.pathname.startsWith("/login"));
  };

  const sam = await person();
  const rae = await person();
  let home;

  await t.test("the owner signs up, verifies, and creates the workspace and its pipeline", async () => {
    await signUp(sam, "Sam Lee", "sam@northwind.test");
    await sam.getByLabel("Workspace name").fill("Northwind Studio");
    await choose(sam, sam, "Currency", "eur", /^EUR · Euro$/);
    await sam.getByRole("button", { name: "Create workspace" }).click();
    // The setup steps are optional; this journey does that work from inside the workspace.
    await sam.getByRole("button", { name: "Set up later" }).click();
    await sam.getByRole("button", { name: "I’m working alone for now" }).click();
    await sam.getByRole("button", { name: "Skip" }).click();
    await sam.getByRole("link", { name: "Open your workspace" }).click();
    await sam.waitForURL(/\/w\/[0-9a-f-]{36}$/);
    home = sam.url();
    await sam.goto(`${home}/deals`);
    await sam.getByRole("button", { name: "Create your pipeline" }).click();
    const dialog = sam.getByRole("dialog", { name: "Create pipeline" });
    await dialog.getByLabel("Pipeline name").fill("New business");
    await dialog.getByRole("button", { name: "Create pipeline" }).click();
    await dialog.waitFor({ state: "detached" });
  });

  await t.test("a colleague is invited by email and joins from the link", async () => {
    await sam.goto(`${home}/settings/members`);
    await sam.getByRole("button", { name: "Invite member" }).click();
    const invite = sam.getByRole("dialog", { name: "Invite a member" });
    await invite.getByLabel("Email").fill("rae@northwind.test");
    await invite.getByRole("button", { name: "Send invitation" }).click();
    await sam.getByText("Invitation sent to rae@northwind.test.").waitFor();
    const link = linkIn(await email("rae@northwind.test", /invite|join/i), "/invitations/accept#token=");
    await rae.goto(link);
    await rae.getByLabel(/^Full name/).fill("Rae Rep");
    await rae.locator("#password").fill(password);
    await rae.getByRole("button", { name: "Create account and join" }).click();
    await rae.waitForURL(home);
  });

  await t.test("she captures a lead, qualifies it and converts it with a deal", async () => {
    await rae.goto(`${home}/leads`);
    await rae.getByRole("button", { name: "New lead" }).first().click();
    const form = rae.getByRole("dialog");
    await form.getByLabel("First name").fill("Jordan");
    await form.getByLabel("Last name").fill("Price");
    await form.getByLabel("Company name").fill("Brightside Bakery");
    await form.getByLabel("Email").fill("jordan@brightside.test");
    await form.getByRole("button", { name: "Create lead" }).click();
    await form.waitFor({ state: "detached" });
    await rae.waitForURL(/\/leads\/[0-9a-f-]{36}/);
    const status = rae.getByRole("region", { name: "Status" });
    await status.getByRole("button", { name: "Qualified" }).click();
    await rae.getByRole("button", { name: "Convert…" }).click();
    const convert = rae.getByRole("dialog", { name: "Convert Jordan Price" });
    await convert.getByLabel("Also create a deal").check();
    await convert.getByLabel("Deal title").fill("Shop refit");
    await convert.getByLabel("Amount (EUR)").fill("12500");
    await convert.getByRole("button", { name: "Convert lead" }).click();
    await convert.waitFor({ state: "detached" });
    await rae.getByRole("link", { name: "Open deal" }).click();
    await rae.getByRole("heading", { level: 1, name: "Shop refit" }).waitFor();
  });

  await t.test("she wins the deal, and the worker adds the onboarding task", async () => {
    await rae.getByRole("button", { name: "Close…" }).click();
    const close = rae.getByRole("dialog", { name: "Close deal" });
    await close.getByRole("radio", { name: /^Won/ }).check();
    await close.getByRole("button", { name: "Close deal" }).click();
    await close.waitFor({ state: "detached" });
    for (let i = 0; i < 100; i += 1) {
      if ((await admin.query("select 1 from tasks where source_deal_id is not null")).rowCount) break;
      await delay(100);
    }
    await rae.goto(`${home}/tasks`);
    await rae.getByText("Onboard: Shop refit").first().waitFor();
  });

  await t.test("the owner sees the sale on the dashboard, finds it by search and reads who did it", async () => {
    await sam.goto(`${home}/dashboard`);
    await sam.getByText(/12,500/).first().waitFor();
    await sam.getByRole("button", { name: "Search", exact: true }).click();
    await sam.getByRole("combobox", { name: "Search leads, contacts, companies, deals and conversations" }).fill("shop refit");
    await sam.getByRole("option", { name: /Shop refit/ }).first().waitFor();
    await sam.keyboard.press("Escape");
    await sam.goto(`${home}/settings/audit`);
    await sam.getByText("Rae Rep").first().waitFor();
    assert.ok((await sam.locator("main").textContent()).includes("Rae Rep"));
  });

  await t.test("signed out, the pages are closed again; nothing failed on the way", async () => {
    await rae.goto(home);
    await rae.getByRole("button", { name: /^Account:/ }).click();
    await rae.getByRole("menuitem", { name: "Sign out" }).click();
    await rae.waitForURL(/\/login/);
    await rae.goto(`${home}/deals`);
    await rae.waitForURL(/\/login/);
    assert.deepEqual(errors, []);
    assert.equal(Number((await admin.query("select count(*) from event_handler_failures")).rows[0].count), 0);
  });
});
