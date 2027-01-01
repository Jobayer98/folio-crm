import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { startStack } from "./stack.mjs";
import { animationBecomes, hasFocus } from "./ui-ready.mjs";
import { startWeb } from "./web-server.mjs";
import { freePort } from "./free-port.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });

/** A promise with its resolver, to hold a routed request until the test lets it go. */
function gate() {
  let open;
  const closed = new Promise((resolve) => {
    open = resolve;
  });
  return { closed, open };
}

const failure = (status, code, requestId) => ({
  status,
  contentType: "application/json",
  body: JSON.stringify({ error: { code, message: "test", requestId } }),
});

// Loading states: route navigation shows the page skeleton at once and keeps
// the shell mounted; initial loads show a busy skeleton, never an empty state, and a failure with its reference;
// pending actions disable at once, keep typed input and recover on failure; a failed background refresh keeps the
// data shown and says so, while an authoritative answer (404) drops it; back navigation shows cached data at once;
// reduced motion stops the spinner; no layout shift on a cold list load; no sideways scroll at 320 px.
test("loading states: navigation, initial load, mutations and background refresh in Chromium", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_loading_ui_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const web = await startWeb(new URL(await app.getUrl()).port);
  cleanup.push(() => web.close());
  process.env.WEB_ORIGIN = web.origin;

  const owner = await user("Sam Lee");
  const ws = await workspace("Northwind Studio", [{ user: owner, role: "OWNER" }]);
  const { rows } = await admin.query(
    `insert into leads (workspace_id, first_name, last_name, source, status, owner_membership_id)
     values ($1, 'Jordan', 'Price', 'REFERRAL', 'NEW', $2), ($1, 'Mia', 'Hoffmann', 'EVENT', 'NEW', $2),
            ($1, 'Ada', 'Quinn', 'WEBSITE', 'QUALIFIED', $2)
     returning id, first_name`,
    [ws.id, ws.memberships[0]],
  );
  const jordan = rows.find((r) => r.first_name === "Jordan").id;
  const mia = rows.find((r) => r.first_name === "Mia").id;
  const ada = rows.find((r) => r.first_name === "Ada").id;
  const base = `${web.origin}/w/${ws.id}`;

  const browser = await chromium.launch();
  cleanup.push(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
  await context.addCookies([{ name: "folio_access", value: owner.cookie.split("=")[1], url: web.origin, httpOnly: true, sameSite: "Lax" }]);
  // Records, for the life of each document, any empty state shown on the leads list, and the layout shift total.
  await context.addInitScript(() => {
    window.__seen = new Set();
    window.__shift = 0;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) if (!entry.hadRecentInput) window.__shift += entry.value;
    }).observe({ type: "layout-shift", buffered: true });
    const look = () => {
      if (document.body?.textContent.includes("No leads yet")) window.__seen.add("empty-leads");
    };
    new MutationObserver(look).observe(document, { subtree: true, childList: true, characterData: true });
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const snap = async (name) => {
    if (shots) await page.screenshot({ path: join(shots, `${name}.png`), fullPage: true });
  };
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  const loading = (label) => page.getByRole("status").filter({ hasText: label });
  const workspaceNav = page.getByRole("navigation", { name: "Workspace" });
  /** Resolves when the router has prefetched `path` (its loading boundary included); register before the link shows. */
  const prefetchOf = (path) =>
    page.waitForResponse((r) => {
      const h = r.request().headers();
      return new URL(r.url()).pathname === path && h["next-router-prefetch"] === "1" && !h["next-router-segment-prefetch"];
    });
  const refreshWarning = page.getByRole("alert").filter({ hasText: "Could not refresh. Showing what was loaded earlier." });

  // Holds route payloads (React Server Component requests) while `routes` is set.
  let routes = null;
  await page.route(
    (url) => !url.pathname.startsWith("/api/"),
    async (route) => {
      const held = routes;
      if (held && route.request().headers().rsc) await held.closed;
      await route.continue();
    },
  );
  const transitions = [];
  context.on("request", (request) => {
    if (request.method() === "POST" && request.url().endsWith("/transition")) transitions.push(request.url());
  });

  await t.test("a cold list load shows a busy skeleton, never the empty state, and does not shift the layout", async () => {
    const held = gate();
    await page.route("**/api/v1/workspaces/*/leads?*", async (route) => {
      await held.closed;
      await route.continue();
    });
    await page.goto(`${base}/leads`);
    await loading("Loading leads").waitFor({ state: "attached" });
    assert.ok(await page.locator('[aria-busy="true"]').count(), "the skeleton region is busy");
    assert.equal(await page.getByText("No leads yet").count(), 0);
    assert.equal(await page.getByText("Rows per page").count(), 1, "the list has pages, and so does its loading view");
    await snap("loading-list-skeleton-1440");
    held.open();
    await page.getByRole("link", { name: "Jordan Price" }).waitFor();
    await page.unroute("**/api/v1/workspaces/*/leads?*");
    assert.deepEqual(await page.evaluate(() => [...window.__seen]), [], "no empty state before the data");
    const shift = await page.evaluate(() => window.__shift);
    assert.ok(shift < 0.1, `cumulative layout shift ${shift} is under 0.1`);
  });

  await t.test("an initial load failure shows the error with its reference and recovers on retry", async () => {
    await page.route("**/api/v1/workspaces/*/leads?*", (route) => route.fulfill(failure(503, "UNAVAILABLE", "req-loading-list")));
    await page.goto(`${base}/leads`);
    const alert = page.getByRole("alert").filter({ hasText: "Reference: req-loading-list" });
    await alert.waitFor();
    assert.equal(await page.getByText("No leads yet").count(), 0, "a failure is not shown as empty");
    await page.unroute("**/api/v1/workspaces/*/leads?*");
    await alert.getByRole("button", { name: "Try again" }).click();
    await page.getByRole("link", { name: "Jordan Price" }).waitFor();
  });

  await t.test("following a link shows the page skeleton at once and keeps the sidebar and header mounted", async () => {
    await page.goto(`${base}/leads`);
    await page.getByRole("link", { name: "Jordan Price" }).waitFor();
    await page.waitForLoadState("networkidle"); // link prefetches (loading boundaries) have arrived
    await page.evaluate(() => {
      window.__aside = document.querySelector("aside");
      window.__header = document.querySelector("header");
    });
    routes = gate();
    await workspaceNav.getByRole("link", { name: "Deals" }).click();
    await loading("Loading page").waitFor({ state: "attached", timeout: 1000 });
    assert.equal(await page.getByRole("link", { name: "Jordan Price" }).count(), 0, "the old page is replaced, not left looking current");
    await snap("loading-route-skeleton-1440");
    routes.open();
    routes = null;
    await page.getByRole("heading", { name: "Deals", level: 1 }).waitFor();
    assert.deepEqual(
      await page.evaluate(() => [window.__aside === document.querySelector("aside"), window.__header === document.querySelector("header")]),
      [true, true],
      "sidebar and header are the same elements after navigation",
    );

    // Inside a section too: list to detail. The row link was prefetched when this document first showed the list.
    await workspaceNav.getByRole("link", { name: "Leads" }).click();
    await page.getByRole("link", { name: "Jordan Price" }).waitFor();
    routes = gate();
    await page.getByRole("link", { name: "Jordan Price" }).click();
    await loading("Loading page").waitFor({ state: "attached", timeout: 1000 });
    routes.open();
    routes = null;
    await page.getByRole("heading", { name: "Jordan Price" }).waitFor();
  });

  await t.test("back and forward show cached pages at once, without an empty state", async () => {
    await page.evaluate(() => window.__seen.clear());
    await page.goBack();
    await page.getByRole("link", { name: "Jordan Price" }).waitFor();
    await page.goForward();
    await page.getByRole("heading", { name: "Jordan Price" }).waitFor();
    assert.deepEqual(await page.evaluate(() => [...window.__seen]), []);
  });

  await t.test("settings tabs stay mounted while the next settings page loads", async () => {
    await page.goto(`${base}/settings`);
    await page.getByRole("heading", { name: "General" }).waitFor();
    await page.waitForLoadState("networkidle");
    await page.evaluate(() => {
      window.__tabs = document.querySelector('nav[aria-label="Settings"]');
    });
    routes = gate();
    await page.getByRole("navigation", { name: "Settings" }).getByRole("link", { name: "Members" }).click();
    await loading("Loading page").waitFor({ state: "attached", timeout: 1000 });
    assert.ok(await page.evaluate(() => window.__tabs === document.querySelector('nav[aria-label="Settings"]')));
    routes.open();
    routes = null;
    await page.getByRole("heading", { name: "Members" }).waitFor();
  });

  // Each with the request that fills its table. None of these tables has pages.
  const plainTables = [
    ["settings/integrations", "integrations/connections", "Loading integrations"],
    ["settings/integrations", "capture-forms", "Loading forms"],
    ["settings/automation", "automation-rules", "Loading rules"],
    ["settings/automation?tab=routing", "routing-rules", "Loading lead routing"],
    ["settings/automation?tab=runs", "automation-runs", "Loading the run history"],
    ["settings/inboxes", "inboxes", "Loading inboxes"],
    ["settings/inboxes", "message-templates", "Loading templates"],
    ["settings/scoring", "scoring-model", "Loading the scoring rules"],
    ["settings/api-keys", "api-keys", "Loading API keys"],
    ["settings/webhooks", "webhooks", "Loading webhooks"],
    ["mailbox", "channel-accounts", "Loading your mailbox"],
  ];
  for (const [path, request, label] of plainTables) {
    await t.test(`a table without pages does not promise them while it loads: ${label}`, async (t) => {
      const held = gate();
      const requested = (url) => new RegExp(`/workspaces/[0-9a-f-]+/${request}$`).test(url.pathname);
      t.after(async () => {
        held.open();
        await page.unroute(requested);
      });
      await page.route(requested, async (route) => {
        await held.closed;
        await route.continue();
      });
      await page.goto(`${base}/${path}`);
      const region = page.locator('[aria-busy="true"]').filter({ has: loading(label) });
      await region.locator("table").first().waitFor();
      for (const [width, height] of [[390, 844], [1440, 900]]) {
        await page.setViewportSize({ width, height });
        await snap(`loading-${label.replaceAll(" ", "-").toLowerCase()}-${width}`);
        assert.ok((await overflow()) <= 0, `no sideways scrolling at ${width} px`);
      }
      assert.equal(await region.getByText("Rows per page").count(), 0);
    });
  }

  await t.test("on a phone the tabs of a page stay in one row, with the chosen one in sight", async (t) => {
    t.after(() => page.setViewportSize({ width: 1440, height: 900 }));
    await page.setViewportSize({ width: 390, height: 844 });
    const row = page.locator('main [role="tablist"]');
    const chosen = row.locator('[aria-selected="true"]');
    const lines = () => row.getByRole("tab").evaluateAll((tabs) => new Set(tabs.map((tab) => tab.getBoundingClientRect().top)).size);
    const inSight = () =>
      row.evaluate((node) => {
        const [outer, inner] = [node, node.querySelector('[aria-selected="true"]')].map((one) => one.getBoundingClientRect());
        // The browser scrolls by whole pixels, and the tabs are not whole pixels wide.
        return inner.left > outer.left - 1 && inner.right < outer.right + 1;
      });
    for (const [path, first, last] of [["calendar", "Calendar", "Booking pages"], ["reports", "Funnel", "Support"]]) {
      await page.goto(`${base}/${path}`);
      await row.getByRole("tab", { name: first, exact: true }).waitFor();
      await snap(`tabs-${path}-first-390`);
      assert.equal(await lines(), 1, `${path}: one row`);
      assert.ok(await inSight(), `${path}: the first tab is in sight`);
      // The tabs go round: the last one is before the first.
      await chosen.focus();
      await page.keyboard.press("ArrowLeft");
      await row.getByRole("tab", { name: last, selected: true }).waitFor();
      await snap(`tabs-${path}-last-390`);
      assert.ok(await inSight(), `${path}: the last tab is in sight once chosen`);
      assert.equal(await lines(), 1);
      assert.ok((await overflow()) <= 0, `${path}: the page itself does not scroll sideways`);
      // A link to that tab shows it too.
      await page.reload();
      await row.getByRole("tab", { name: last, selected: true }).waitFor();
      assert.ok(await inSight(), `${path}: the last tab is in sight when the page opens on it`);
    }
  });

  await t.test("tabs on every kind of page: one row on a phone, all reached with the arrow keys, and in sight after the screen turns", async (t) => {
    t.after(() => page.setViewportSize({ width: 1440, height: 900 }));
    const inSight = (tab) =>
      tab.evaluate((node) => {
        const [outer, inner] = [node.parentElement, node].map((one) => one.getBoundingClientRect());
        return inner.left > outer.left - 1 && inner.right < outer.right + 1;
      });
    for (const path of ["calendar", "reports", "tasks", "settings/automation", `leads/${jordan}`]) {
      await page.setViewportSize({ width: 320, height: 700 });
      await page.goto(`${base}/${path}`);
      const tabs = page.locator('main [role="tablist"]').first().getByRole("tab");
      await tabs.first().waitFor();
      // What the member may open is known once nothing loads any more.
      await page.waitForFunction(() => !document.querySelector('main [aria-busy="true"]'));
      assert.ok((await overflow()) <= 0, `${path}: the page does not scroll sideways at 320 px`);
      const names = await tabs.allTextContents();
      await tabs.and(page.locator('[aria-selected="true"]')).focus();
      for (let step = 1; step <= names.length; step += 1) {
        await page.keyboard.press("ArrowRight");
        const tab = tabs.nth(step % names.length);
        assert.ok(await hasFocus(tab), `${path}: ${names[step % names.length]} has the focus`);
        await tab.and(page.locator('[aria-selected="true"]')).waitFor();
        assert.ok(await inSight(tab), `${path}: ${names[step % names.length]} is in sight`);
      }
      // The last tab, chosen where all fit, and then the window gets narrow, as when a tablet is turned.
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.keyboard.press("ArrowLeft");
      assert.ok(await hasFocus(tabs.last()));
      await page.setViewportSize({ width: 320, height: 700 });
      await page.waitForFunction(() => {
        const tab = document.activeElement;
        const [outer, inner] = [tab.parentElement, tab].map((one) => one.getBoundingClientRect());
        return tab.role === "tab" && inner.left > outer.left - 1 && inner.right < outer.right + 1;
      }, null, { timeout: 5_000 }).catch(() => assert.fail(`${path}: the chosen tab is out of sight after the screen turned`));
      await snap(`tabs-${path.split("/").slice(0, 2).map((part) => (part === jordan ? "record" : part)).join("-")}-focus-320`);
    }
  });

  await t.test("the open section stays in sight in the Settings navigation after the screen turns, and the page does not jump", async (t) => {
    t.after(() => page.setViewportSize({ width: 1440, height: 900 }));
    const nav = page.getByRole("navigation", { name: "Settings" });
    const inSight = () =>
      page.waitForFunction(() => {
        const row = document.querySelector('nav[aria-label="Settings"]');
        const [outer, inner] = [row, row.querySelector("[aria-current]")].map((one) => one.getBoundingClientRect());
        return inner.left > outer.left - 1 && inner.right < outer.right + 1;
      }, null, { timeout: 5_000 });
    for (const [path, section] of [["webhooks", "Webhooks"], ["inboxes", "Inboxes"]]) {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(`${base}/settings/${path}`);
      await nav.locator("[aria-current]").filter({ hasText: section }).waitFor();
      await page.waitForFunction(() => !document.querySelector('main [aria-busy="true"]'));
      await page.setViewportSize({ width: 390, height: 500 });
      await inSight().catch(() => assert.fail(`${section} is out of sight after the screen turned`));
      await snap(`settings-nav-${path}-390`);
      // Further down the page, a turn leaves the reader where they are.
      await page.evaluate(() => window.scrollTo(0, 150));
      assert.ok((await page.evaluate(() => window.scrollY)) > 100, "the page is long enough to scroll");
      await page.setViewportSize({ width: 320, height: 500 });
      await inSight();
      assert.ok((await page.evaluate(() => window.scrollY)) > 100, "the page stays where it was");
      // Opened straight at this width.
      await page.reload();
      await nav.locator("[aria-current]").waitFor();
      await inSight();
    }
  });

  await t.test("AC-SUP-010 the support report's loading view stays inside its cards on a narrow phone", async (t) => {
    const held = gate();
    const requested = /\/reports\/support/;
    t.after(async () => {
      held.open();
      await page.unroute(requested);
      await page.setViewportSize({ width: 1440, height: 900 });
    });
    await page.route(requested, async (route) => {
      await held.closed;
      await route.continue();
    });
    await page.setViewportSize({ width: 320, height: 700 });
    await page.goto(`${base}/reports?view=support`);
    const figure = page.locator('[aria-hidden="true"] span').filter({ hasText: "Targets met" });
    await figure.waitFor();
    await snap("loading-support-report-320");
    const beyond = await figure.evaluate((node) => {
      const cell = node.parentElement;
      const inner = cell.getBoundingClientRect().right - Number.parseFloat(getComputedStyle(cell).paddingRight);
      return [...cell.querySelectorAll("div")].filter((bar) => bar.getBoundingClientRect().right > inner + 1).length;
    });
    assert.equal(beyond, 0, "no bar runs past its figure");
  });

  await t.test("a pending action disables at once, sends once, keeps typed input and recovers on failure", async (t) => {
    // Whatever happens here, the next tests start with the request released, the route gone and motion reduced.
    let held = null;
    t.after(async () => {
      held?.open();
      await page.unroute("**/transition");
      await page.emulateMedia({ reducedMotion: "reduce" });
    });
    await page.goto(`${base}/leads/${jordan}`);
    await page.getByRole("heading", { name: "Jordan Price" }).waitFor();
    await page.getByRole("button", { name: "Disqualify…" }).click();
    const dialog = page.getByRole("alertdialog");
    await dialog.getByLabel("Reason").fill("Budget moved to next year");
    held = gate();
    await page.route("**/transition", async (route) => {
      await held.closed;
      await route.fulfill(failure(503, "UNAVAILABLE", "req-loading-action"));
    });
    const before = transitions.length;
    await dialog.getByRole("button", { name: "Disqualify lead" }).click();
    const pending = dialog.getByRole("button", { name: "Disqualifying…" });
    await pending.waitFor();
    assert.ok(await pending.isDisabled(), "disabled while in flight");
    await dialog.getByLabel("Reason").press("Enter").catch(() => {});
    await pending.click({ force: true }).catch(() => {});
    // Reduced motion: the spinner stands still; without it, it turns. A changed media setting reaches the page's
    // styles a little later, so each reading waits for it.
    const spinner = dialog.locator(".button-spinner");
    assert.equal(await animationBecomes(spinner, "none"), "none");
    await page.emulateMedia({ reducedMotion: "no-preference" });
    assert.equal(await animationBecomes(spinner, "button-spin"), "button-spin");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await snap("loading-action-pending-1440");
    held.open();
    await dialog.getByText("Reference: req-loading-action").waitFor();
    assert.equal(transitions.length - before, 1, "one request for repeated submits");
    assert.ok(await dialog.getByRole("button", { name: "Disqualify lead" }).isEnabled(), "control restored");
    assert.equal(await dialog.getByLabel("Reason").inputValue(), "Budget moved to next year", "typed input kept");
    await page.unroute("**/transition");
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
  });

  await t.test("a failed background refresh keeps the data shown, says so, and recovers on retry", async (t) => {
    // Client navigation from the list, so the list is in this document's cache when we come back to it.
    await page.goto(`${base}/leads`);
    await page.getByRole("link", { name: "Jordan Price" }).click();
    await page.getByRole("heading", { name: "Jordan Price" }).waitFor();
    const detail = `**/api/v1/workspaces/*/leads/${jordan}`;
    t.after(async () => {
      await page.unroute(detail);
      await page.unroute("**/api/v1/workspaces/*/leads?*");
    });
    await page.route(detail, (route) =>
      route.request().method() === "GET" ? route.fulfill(failure(503, "UNAVAILABLE", "req-loading-refresh")) : route.continue(),
    );
    // The status change succeeds; the refetch after it fails.
    await page.getByRole("button", { name: /Contacted/ }).first().click();
    await refreshWarning.waitFor();
    await refreshWarning.getByText("Reference: req-loading-refresh").waitFor();
    await page.getByRole("heading", { name: "Jordan Price" }).waitFor();
    for (const width of [320, 1440]) {
      await page.setViewportSize({ width, height: 800 });
      assert.ok((await overflow()) <= 0, `no sideways scroll at ${width}px`);
      await snap(`loading-refresh-failure-${width}`);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.unroute(detail);
    await refreshWarning.getByRole("button", { name: "Try again" }).click();
    await refreshWarning.waitFor({ state: "detached" });
    await page.getByRole("heading", { name: "Jordan Price" }).waitFor();

    // The list was invalidated by the change; its refetch fails too: rows stay, with the same notice.
    await page.route("**/api/v1/workspaces/*/leads?*", (route) => route.fulfill(failure(503, "UNAVAILABLE", "req-loading-list-refresh")));
    await workspaceNav.getByRole("link", { name: "Leads" }).click();
    await refreshWarning.getByText("Reference: req-loading-list-refresh").waitFor();
    await page.getByRole("link", { name: "Jordan Price" }).waitFor();
    await page.unroute("**/api/v1/workspaces/*/leads?*");
  });

  await t.test("an authoritative answer on refresh (404) drops the data instead of keeping it", async () => {
    await page.goto(`${base}/leads/${mia}`);
    await page.getByRole("heading", { name: "Mia Hoffmann" }).waitFor();
    const detail = `**/api/v1/workspaces/*/leads/${mia}`;
    await page.route(detail, (route) =>
      route.request().method() === "GET" ? route.fulfill(failure(404, "NOT_FOUND", "req-loading-gone")) : route.continue(),
    );
    await page.getByRole("button", { name: /Contacted/ }).first().click();
    await page.getByRole("heading", { name: "Lead not found" }).waitFor();
    assert.equal(await page.getByRole("heading", { name: "Mia Hoffmann" }).count(), 0);
    assert.equal(await refreshWarning.count(), 0);
    await page.unroute(detail);
  });

  await t.test("a failed load is not shown as empty; offline, a retry says to check the connection", async () => {
    // Pipelines load with the lead page (for the conversion dialog). The first load fails on the server.
    await page.route("**/api/v1/workspaces/*/pipelines*", (route) => route.fulfill(failure(503, "UNAVAILABLE", "req-loading-pipelines")));
    await page.goto(`${base}/leads/${ada}`);
    await page.getByRole("heading", { name: "Ada Quinn" }).waitFor();
    await page.getByRole("button", { name: "Convert…" }).click();
    const dialog = page.getByRole("dialog", { name: "Convert Ada Quinn" });
    await dialog.getByText("Reference: req-loading-pipelines").waitFor();
    assert.equal(await dialog.getByText("No pipeline has an open stage yet").count(), 0, "a failure is not shown as empty");
    // Offline, the retry runs and fails at once with the connection message instead of pausing silently.
    await page.unroute("**/api/v1/workspaces/*/pipelines*");
    await context.setOffline(true);
    await dialog.getByRole("button", { name: "Try again" }).click();
    const offline = dialog.getByRole("alert").filter({ hasText: "Check your connection and try again." });
    await offline.waitFor();
    await context.setOffline(false);
    await offline.getByRole("button", { name: "Try again" }).click();
    // This workspace has no pipeline: now that the answer arrived, the empty message is the truth.
    await dialog.getByText("No pipeline has an open stage yet, so a deal can't be added here.").waitFor();
    assert.equal(await dialog.getByRole("alert").count(), 0);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
  });

  await t.test("the route skeleton fits a phone and the drawer navigation shows it at once", async () => {
    await page.setViewportSize({ width: 375, height: 800 });
    await page.goto(`${base}/leads`);
    await page.getByRole("link", { name: "Jordan Price" }).first().waitFor();
    await page.waitForLoadState("networkidle");
    // Drawer links are prefetched when they become visible; a click before that waits one round trip for the
    // skeleton.
    const dealsPrefetch = prefetchOf(`/w/${ws.id}/deals`);
    await page.getByRole("button", { name: "Open navigation" }).click();
    await dealsPrefetch;
    routes = gate();
    await page.getByRole("dialog").getByRole("link", { name: "Deals" }).click();
    // While the drawer closes, Radix hides the rest of the page from the accessibility tree: query the DOM.
    await page.locator('[role="status"]', { hasText: "Loading page" }).waitFor({ state: "attached", timeout: 1000 });
    assert.ok((await overflow()) <= 0, "no sideways scroll at 375px");
    await snap("loading-route-skeleton-375");
    routes.open();
    routes = null;
    await page.getByRole("heading", { name: "Deals", level: 1 }).waitFor();
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  assert.deepEqual(errors, []);
});
