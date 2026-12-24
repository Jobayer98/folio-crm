import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { startStack } from "./stack.mjs";
import { startWeb } from "./web-server.mjs";
import { freePort } from "./free-port.mjs";

// Retained memory over repeated use, and page speed, on the built app. Board moves are measured in board-browser.
test("Memory and page speed in Chromium", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_memory_browser");
  const owner = await user("Olive Owner");
  const spaces = [];
  for (const name of ["Alpha", "Bravo"]) {
    const ws = await workspace(name, [{ user: owner, role: "OWNER" }]);
    spaces.push({ name, id: ws.id });
    await admin.query(
      `insert into leads (workspace_id, first_name, last_name, email, source, owner_membership_id)
       select $1, 'Lead', $3 || lpad(i::text, 3, '0'), 'lead' || i || '@example.test', 'REFERRAL', $2 from generate_series(1, 60) i`,
      [ws.id, ws.memberships[0], `${name} `],
    );
  }
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const web = await startWeb(new URL(await app.getUrl()).port);
  cleanup.push(() => web.close());
  process.env.WEB_ORIGIN = web.origin;
  const browser = await chromium.launch();
  cleanup.push(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await context.addCookies([{ name: "folio_access", value: owner.cookie.split("=")[1], url: web.origin }]);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  const cdp = await context.newCDPSession(page);
  await cdp.send("HeapProfiler.enable");
  const sample = async () => {
    // Twice: what the first round frees can release more.
    for (let i = 0; i < 2; i += 1) await cdp.send("HeapProfiler.collectGarbage");
    const counters = await cdp.send("Memory.getDOMCounters");
    const { usedSize } = await cdp.send("Runtime.getHeapUsage");
    return { nodes: counters.nodes, listeners: counters.jsEventListeners, documents: counters.documents, heapMb: Math.round(usedSize / 104857.6) / 10 };
  };
  /** Repeats `step`, and compares the state after a warm-up with the state at the end. */
  const steady = async (what, warm, rounds, step) => {
    const samples = [];
    for (let i = 1; i <= rounds; i += 1) {
      await step(i);
      if (i === warm || i === Math.round((warm + rounds) / 2) || i === rounds) {
        await page.waitForTimeout(500);
        samples.push({ round: i, ...(await sample()) });
      }
    }
    console.log(`${what}: ${JSON.stringify(samples)}`);
    const [first, , last] = samples;
    for (const [key, share, slack] of [["nodes", 1.1, 200], ["listeners", 1.1, 50], ["heapMb", 1.25, 1]]) {
      assert.ok(last[key] <= first[key] * share + slack, `${what}: ${key} grew from ${first[key]} to ${last[key]}`);
    }
  };
  const home = `${web.origin}/w/${spaces[0].id}`;

  await t.test("20 dialogs opened and closed", async () => {
    await page.goto(`${home}/leads`);
    await page.getByRole("link", { name: /Alpha 0/ }).first().waitFor();
    await steady("dialogs", 5, 25, async () => {
      await page.getByRole("button", { name: "New lead" }).first().click();
      await page.getByRole("dialog").waitFor();
      await page.keyboard.press("Escape");
      await page.getByRole("dialog").waitFor({ state: "detached" });
    });
  });

  await t.test("20 records opened from the list and left again", async () => {
    await steady("records", 5, 25, async (i) => {
      // The same three records, so cached data is not mistaken for growth.
      await page.getByRole("link", { name: /Alpha 0/ }).nth(i % 3).click();
      await page.getByRole("heading", { level: 1, name: /Alpha 0/ }).waitFor();
      await page.goBack();
      await page.getByRole("searchbox", { name: "Search leads" }).waitFor();
    });
  });

  await t.test("20 workspace switches: the old workspace's data goes", async () => {
    await page.goto(home);
    await steady("switches", 6, 26, async (i) => {
      const to = spaces[i % 2];
      await page.getByRole("button", { name: /Switch workspace/ }).click();
      await page.getByRole("menuitem", { name: new RegExp(to.name) }).click();
      await page.getByRole("button", { name: new RegExp(`Current workspace: ${to.name}`) }).waitFor();
      await page.waitForURL(new RegExp(to.id));
    });
    assert.deepEqual(errors, []);
  });

  await t.test("page speed on this machine: LCP, CLS and the slowest interaction", async () => {
    const results = [];
    for (const path of ["/login", "", "/dashboard", "/leads", "/deals", "/tasks", "/reports"]) {
      const runs = [];
      for (let i = 0; i < 4; i += 1) {
        const fresh = await browser.newContext({ viewport: { width: 1280, height: 800 } });
        if (path !== "/login") await fresh.addCookies([{ name: "folio_access", value: owner.cookie.split("=")[1], url: web.origin }]);
        const p = await fresh.newPage();
        await p.addInitScript(() => {
          window.vitals = { lcp: 0, cls: 0, inp: 0 };
          new PerformanceObserver((list) => { window.vitals.lcp = list.getEntries().at(-1).startTime; }).observe({ type: "largest-contentful-paint", buffered: true });
          new PerformanceObserver((list) => { for (const e of list.getEntries()) if (!e.hadRecentInput) window.vitals.cls += e.value; }).observe({ type: "layout-shift", buffered: true });
          new PerformanceObserver((list) => { for (const e of list.getEntries()) if (e.interactionId) window.vitals.inp = Math.max(window.vitals.inp, e.duration); }).observe({ type: "event", durationThreshold: 16, buffered: true });
        });
        await p.goto(path === "/login" ? `${web.origin}/login` : home + path);
        await p.locator("h1").first().waitFor();
        await p.waitForTimeout(1_500);
        const { lcp, cls } = await p.evaluate(() => window.vitals);
        for (const key of ["Tab", "Tab", "Tab", "Enter", "Escape"]) await p.keyboard.press(key);
        await p.waitForTimeout(200);
        const inp = await p.evaluate(() => window.vitals.inp).catch(() => 0);
        runs.push({ lcp, cls, inp });
        await fresh.close();
      }
      // Four runs: the third smallest is the 75th percentile.
      const p75 = (key) => runs.map((r) => r[key]).sort((a, b) => a - b)[2];
      results.push({ path: path || "/", lcpMs: Math.round(p75("lcp")), cls: Math.round(p75("cls") * 1000) / 1000, inpMs: p75("inp") });
    }
    console.log(`page speed: ${JSON.stringify(results)}`);
    for (const r of results) {
      assert.ok(r.lcpMs > 0 && r.lcpMs <= 2_500, `LCP ${r.path} ${r.lcpMs} ms`);
      assert.ok(r.cls <= 0.1, `CLS ${r.path} ${r.cls}`);
      assert.ok(r.inpMs <= 200, `INP ${r.path} ${r.inpMs} ms`);
    }
  });
});
