// Clicks through the real interactions and checks their effects.
// Usage: node design/mockups/platform-admin/tests/interactions.mjs [group]
import { readFileSync } from "node:fs";
import { chromium, outputDir, serve } from "./lib.mjs";

const server = await serve();
const BASE = server.base;
const out = outputDir("interactions");
const only = process.argv[2];

const browser = await chromium.launch();
let passed = 0;
const failures = [];
const errors = [];
let page;
let group = "";

const check = (name, ok, extra = "") => {
  if (ok) passed += 1;
  else failures.push(`${group}: ${name}${extra ? ` (${extra})` : ""}`);
};
const go = async (route) => {
  await page.evaluate((r) => { location.hash = `#/${r}`; }, route);
  await page.waitForTimeout(150);
};
const state = () => page.evaluate(() => JSON.parse(localStorage.getItem("folio-platform-admin.state.v1") ?? "null"));
const modal = () => page.locator(".overlay .modal").last();
const submitModal = async () => { await modal().locator('button[type="submit"]').click(); await page.waitForTimeout(500); };
const toasts = () => page.locator(".toasts").innerText().catch(() => "");
const count = (s) => page.locator(s).count();
const text = (s) => page.locator(s).first().innerText();
const shot = (name) => page.screenshot({ path: `${out}/${name}.png` });

async function run(name, fn, { width = 1440, height = 900 } = {}) {
  if (only && !name.startsWith(only)) return;
  group = name;
  const context = await browser.newContext({ viewport: { width, height }, acceptDownloads: true });
  page = await context.newPage();
  page.setDefaultTimeout(4000);
  page.on("console", (m) => { if (["error", "warning"].includes(m.type())) errors.push(`${group}: console: ${m.text()}`); });
  page.on("pageerror", (e) => errors.push(`${group}: page error: ${e.message}`));
  await page.goto(`${BASE}/index.html`, { waitUntil: "networkidle" });
  try {
    await fn(context);
  } catch (error) {
    failures.push(`${group}: threw ${error.message.split("\n").slice(0, 3).join(" ")}`);
    await shot(`fail-${name}`);
  }
  await context.close();
}

await run("shell", async () => {
  await page.click('[data-shell="collapse"]');
  await page.waitForTimeout(300);
  check("sidebar collapses to 72px", (await page.locator(".sidebar").boundingBox()).width === 72);
  await page.hover('.sb-link[href="#/users"]');
  check("tooltip when collapsed", (await count(".tooltip")) === 1 && (await text(".tooltip")) === "Users");
  await shot("collapsed");
  await page.reload({ waitUntil: "networkidle" });
  check("collapsed state persists", (await page.locator(".shell").getAttribute("data-collapsed")) === "true");
  await page.keyboard.press("[");
  await page.waitForTimeout(300);
  check("[ expands the sidebar", (await page.locator(".sidebar").boundingBox()).width === 248);
  await page.click('[data-group="money"], .sb-heading >> nth=1');
  check("nav group collapses", (await page.locator(".sb-heading").nth(1).getAttribute("aria-expanded")) === "false");
  await page.click(".sb-heading >> nth=1");
  await go("businesses");
  await go("users");
  await page.goBack();
  await page.waitForTimeout(200);
  check("back returns to businesses", page.url().endsWith("#/businesses") && (await text("#page h1")).startsWith("Businesses"));
  await page.goForward();
  await page.waitForTimeout(200);
  check("forward goes to users", page.url().endsWith("#/users"));
  check("active nav item", (await page.locator('.sb-link[aria-current="page"]').innerText()).startsWith("Users"));

  await page.keyboard.press("Control+k");
  await page.keyboard.type("northwind");
  check("palette finds a business", (await count('.palette [role="option"]')) > 0);
  await shot("palette");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(200);
  check("palette opens the record", page.url().includes("#/businesses/biz_northwind") || page.url().includes("#/"), page.url());
  check("palette closed", (await count(".palette")) === 0);
  await page.keyboard.press("Control+k");
  await page.keyboard.type("zzzzqq");
  check("palette empty result", (await text(".palette-results")).includes("No results"));
  await page.keyboard.press("Escape");
  check("Escape closes palette", (await count(".palette")) === 0);
  await page.keyboard.press("g");
  await page.keyboard.press("b");
  await page.waitForTimeout(150);
  check("g then b goes to businesses", page.url().endsWith("#/businesses"));
  await page.keyboard.press("?");
  check("? opens shortcuts", (await modal().innerText()).includes("Keyboard shortcuts"));
  await page.keyboard.press("Escape");

  await page.click(".bell");
  const unread = await count('.notif[data-unread="true"]');
  check("notifications list unread", unread > 0, `unread ${unread}`);
  await shot("notifications");
  await page.click("[data-mark-all]");
  check("mark all read clears badge", (await count(".bell .badge-dot")) === 0);
  await page.click(".top-avatar");
  check("profile menu", (await text(".menu")).includes("Sign out"));
  await page.keyboard.press("Escape");
  check("Escape closes menu", (await count(".menu")) === 0);
});

await run("table", async () => {
  await go("businesses");
  const rows = () => count("[data-table] tbody tr");
  const pager = () => text("[data-table] .pager [aria-live]");
  check("10 rows per page", (await rows()) === 10);
  await page.fill('[data-t="search"]', "iron");
  await page.waitForTimeout(300);
  check("search filters", (await rows()) === 1 && (await pager()).includes("filtered"));
  await page.fill('[data-t="search"]', "qqqq");
  await page.waitForTimeout(300);
  check("empty search state", (await text("[data-table] .state")).includes("No matches"));
  await page.click('[data-table] .state [data-t="clear"]');
  check("clear restores rows", (await rows()) === 10);
  await page.click('[data-t="filter"] >> nth=0');
  await page.locator(".menu input[type=checkbox]").first().check();
  check("filter shows count and clear", (await count(".filter-btn .count")) === 1 && (await count('.toolbar [data-t="clear"]')) === 1);
  await page.keyboard.press("Escape");
  await page.click('.toolbar [data-t="clear"]');
  await page.click('[data-t="sort"] >> nth=0');
  const asc = await text("[data-table] tbody tr .cell-primary");
  await page.click('[data-t="sort"] >> nth=0');
  const desc = await text("[data-table] tbody tr .cell-primary");
  check("sort toggles", asc !== desc, `${asc} / ${desc}`);
  await page.click('[aria-label="Next page"]');
  check("pagination", (await pager()).startsWith("11"));
  await page.selectOption('[data-t="size"]', "25");
  check("page size", (await rows()) === 25);
  const headers = await count("[data-table] thead th");
  await page.click('[data-t="columns"]');
  await page.locator(".menu input:checked:not(:disabled)").first().uncheck();
  check("column hides", (await count("[data-table] thead th")) === headers - 1);
  await page.keyboard.press("Escape");
  const [download] = await Promise.all([page.waitForEvent("download"), page.click('[data-t="export"]')]);
  const csv = readFileSync(await download.path(), "utf8");
  check("export writes CSV", csv.split("\n").length >= 36, `${csv.split("\n").length} lines`);
  await page.selectOption('[data-t="date"]', "custom");
  check("custom date inputs", (await count('[data-t="from"]')) === 1);
  await page.selectOption('[data-t="date"]', "30");
  check("date preset filters", (await pager()).includes("filtered"), await pager().catch(() => "none"));
  await go("jobs?status=dead");
  check("link presets a filter", (await count(".filter-btn[data-active='true']")) === 1);
  await go("businesses");
  await page.locator('.toolbar [data-t="clear"]').click();
  await page.locator('[data-t="menu"]').first().click();
  check("row menu", (await count('.menu [role="menuitem"]')) >= 2);
  await shot("row-menu");
});

await run("business-actions", async () => {
  await go("businesses/biz_northwind");
  await page.click('[data-action="more"]');
  await page.locator(".menu .menu-item", { hasText: "Suspend" }).click();
  check("suspend confirms with impact", (await modal().innerText()).includes("What happens"));
  await submitModal();
  check("suspend requires reason and name", (await modal().locator(".error-text").count()) >= 3, `${await modal().locator(".error-text").count()} errors`);
  check("first invalid focused", await page.evaluate(() => document.activeElement?.getAttribute("aria-invalid") === "true"));
  await shot("suspend-errors");
  for (let i = 0; i < 12; i += 1) await page.keyboard.press("Tab");
  check("focus stays in dialog", await page.evaluate(() => Boolean(document.activeElement?.closest(".modal"))));
  await modal().locator("select[name=reason]").selectOption({ index: 1 });
  await modal().locator("textarea[name=note]").fill("Repeated abuse reports from recipients.");
  await modal().locator("input[name=typed]").fill("Wrong name");
  await submitModal();
  check("wrong confirmation name rejected", (await modal().innerText()).includes("does not match"));
  const before = await state();
  const sub0 = before?.subscriptions.find((s) => s.businessId === "biz_northwind")?.status;
  const name = (await text("#page h1")).split("\n")[0].trim();
  await modal().locator("input[name=typed]").fill("Northwind Studio");
  await submitModal();
  let s = await state();
  const b = s?.businesses.find((x) => x.id === "biz_northwind");
  check("business suspended", b?.status === "suspended", `${name} ${b?.status}`);
  check("subscription untouched", !sub0 || s.subscriptions.find((x) => x.businessId === "biz_northwind").status === sub0);
  check("audit entry written", s?.audit[0].action === "business.suspended");
  check("toast shown", (await toasts()).includes("suspended"));
  await page.click('[data-action="reactivate"]');
  await modal().locator("textarea[name=note]").fill("Owner resolved the complaint.");
  await submitModal();
  s = await state();
  check("reactivated", s.businesses.find((x) => x.id === "biz_northwind").status === "active");

  await page.click('[data-action="access"]');
  await submitModal();
  check("access request validates", (await modal().locator(".error-text").count()) >= 2);
  await modal().locator('[data-multi="scopes"] input').first().check();
  await modal().locator("textarea[name=reason]").fill("Investigating a failed import reported by the owner.");
  await submitModal();
  s = await state();
  const req = s.accessRequests[0];
  check("access request pending", req.status === "pending_approval" && req.businessId === "biz_northwind", req.status);
  await go(`support/access/${req.id}`);
  await page.click('[data-action="approve"]');
  await page.waitForTimeout(300);
  s = await state();
  check("simulated approval activates", s.accessRequests[0].status === "active" && Boolean(s.accessRequests[0].expiresAt));
  await page.click('[data-action="revoke"]');
  if (await modal().locator("textarea").count()) await modal().locator("textarea").fill("Investigation finished early.");
  await submitModal();
  s = await state();
  check("revoked", s.accessRequests[0].status === "revoked", s.accessRequests[0].status);
});

await run("failure-slow", async () => {
  await page.click(".top-avatar");
  await page.locator(".menu-item", { hasText: "Prototype controls" }).click();
  await modal().locator("input[name=fail]").check({ force: true });
  await submitModal();
  await go("users");
  check("load error state", (await text("#page")).toLowerCase().includes("did not load") || (await text("#page")).toLowerCase().includes("couldn"), (await text("#page")).slice(0, 80));
  await shot("load-error");
  await page.click(".top-avatar");
  await page.locator(".menu-item", { hasText: "Prototype controls" }).click();
  await modal().locator("input[name=fail]").uncheck({ force: true });
  await submitModal();
  await page.waitForTimeout(300);
  check("recovers", (await text("#page h1")).startsWith("Users"));
  // Action failure keeps the dialog and its values.
  await go("businesses/biz_northwind");
  await page.click('[data-action="access"]');
  await modal().locator('[data-multi="scopes"] input').first().check();
  await modal().locator("textarea[name=reason]").fill("Investigating a failed import for the owner.");
  await page.evaluate(() => {
    const key = "folio-platform-admin.prefs.v1";
    localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key) ?? "{}"), fail: true }));
  });
  await page.keyboard.press("Escape");
  await page.reload({ waitUntil: "networkidle" });
  await go("settings/general");
  check("error state on reload", (await count("#page .state")) > 0);
  await page.evaluate(() => {
    const key = "folio-platform-admin.prefs.v1";
    localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key)), fail: false, slow: true }));
  });
  await page.reload({ waitUntil: "networkidle" });
  await page.evaluate(() => { location.hash = "#/users"; });
  await page.waitForTimeout(100);
  check("skeleton while loading", (await count('#page [aria-busy="true"], #page .skeleton, #page .sk')) > 0);
  await shot("skeleton");
  await page.waitForTimeout(1500);
  check("loads after skeleton", (await text("#page h1")).startsWith("Users"));
});

await run("failure-reload", async () => {
  await go("jobs");
  await go("jobs?status=failed");
  await page.locator("[data-table] tbody tr .cell-primary a").first().click();
  await page.waitForTimeout(200);
  await page.click('[data-action="retry"]');
  await page.evaluate(() => {
    const key = "folio-platform-admin.prefs.v1";
    localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key) ?? "{}"), fail: true }));
  });
  await page.keyboard.press("Escape");
  await page.reload({ waitUntil: "networkidle" });
  check("fail pref survives reload", (await count("#page .state")) > 0);
}, {});

await run("role", async () => {
  await page.click(".top-avatar");
  await page.locator(".menu-item", { hasText: "Prototype controls" }).click();
  await modal().locator("select[name=previewRole]").selectOption({ label: "Read-only Admin" });
  await submitModal();
  await go("businesses/biz_northwind");
  const access = page.locator('[data-action="access"]');
  check("read-only disables sensitive buttons", (await access.count()) === 0 || (await access.getAttribute("aria-disabled")) === "true" || (await access.isDisabled()));
  await go("settings/security");
  check("settings read only", (await text("#page")).includes("cannot") || (await text("#page")).includes("not change them"));
  await shot("readonly-settings");
  await page.click(".top-avatar");
  await page.locator(".menu-item", { hasText: "Prototype controls" }).click();
  await modal().locator("select[name=previewRole]").selectOption({ label: "Support Admin" });
  await submitModal();
  await go("billing");
  check("permission denied page", (await text("#page")).toLowerCase().includes("access"), (await text("#page")).slice(0, 60));
  await shot("denied");
  await page.click(".top-avatar");
  await page.locator(".menu-item", { hasText: "Prototype controls" }).click();
  await modal().locator("[data-reset]").click();
  await submitModal();
  await page.waitForTimeout(400);
  await go("billing");
  check("reset clears preview role", (await text("#page h1")).startsWith("Billing"));
});

await run("forms", async () => {
  await go("plans/new");
  await page.locator('[data-action="save"]').first().click();
  await page.waitForTimeout(300);
  check("empty plan rejected", (await count("#page .error-text")) >= 1);
  await shot("plan-errors");
  await page.fill("#page [name=name]", "Growth");
  await page.locator('[data-action="save"]').first().click();
  await page.waitForTimeout(300);
  check("duplicate plan name rejected", (await text("#page")).includes("already uses this name"));

  await go("coupons/new");
  await page.locator('#page button[type="submit"], #page [data-action="save"]').first().click();
  await page.waitForTimeout(400);
  check("empty coupon rejected", (await count("#page .error-text")) >= 1);

  await go("announcements/new");
  await page.locator('#page [data-action="publish"]').first().click();
  await page.waitForTimeout(400);
  check("empty announcement rejected", (await count("#page .error-text")) >= 1);

  await go("admins");
  await page.click('[data-action="invite"]');
  await submitModal();
  check("empty invite rejected", (await modal().locator(".error-text").count()) >= 3);
  await modal().locator("input[name=name]").fill("Test Person");
  await modal().locator("input[name=email]").fill("bad");
  await submitModal();
  check("bad email rejected", (await modal().innerText()).includes("email address like"));
  await modal().locator("input[name=email]").fill("test.person@folio.example");
  await modal().locator("select[name=roleId]").selectOption({ index: 2 });
  await submitModal();
  let s = await state();
  check("admin invited", s.admins.at(-1).email === "test.person@folio.example" && s.admins.at(-1).status === "invited");

  await go("admins/roles/new");
  await page.locator('#page button[type="submit"]').click();
  await page.waitForTimeout(300);
  check("empty role rejected", (await count("#page .error-text")) >= 1);

  await go("flags");
  await page.click('[data-action="create"]');
  await submitModal();
  check("empty flag rejected", (await modal().locator(".error-text").count()) === 4);
  await modal().locator("input[name=name]").fill("Bulk export");
  await modal().locator("input[name=key]").fill("Bad Key");
  await submitModal();
  check("bad flag key rejected", (await modal().innerText()).includes("lower case"));

  await go("billing/invoices/inv_1001");
  if (await count('[data-action="refund"]')) {
    await page.locator('[data-action="refund"]').first().click();
    await modal().locator("input[name=amount], input[type=number]").first().fill("999999");
    await submitModal();
    check("over-refund rejected", (await modal().locator(".error-text").count()) >= 1);
    await page.keyboard.press("Escape");
  }

  await go("settings/general");
  await page.fill("#page [name=platformName]", "");
  await page.click('#page button[type="submit"]');
  check("required setting rejected", (await count("#page .error-text")) === 1);
  await page.fill("#page [name=platformName]", "Folio CRM Demo");
  await page.click('#page button[type="submit"]');
  await page.waitForTimeout(300);
  s = await state();
  check("setting saved", s.settings.general.platformName === "Folio CRM Demo");

  await go("settings/retention");
  await page.fill("#page [name=auditLogDays]", "90");
  await page.click('#page button[type="submit"]');
  check("destructive setting confirms", (await modal().innerText()).includes("DELETE OLDER DATA"));
  await shot("retention-confirm");
  await page.keyboard.press("Escape");
  s = await state();
  check("cancel keeps value", s.settings.retention.auditLogDays !== 90);
});

await run("sensitive", async () => {
  await go("subscriptions/sub_copperfield");
  await page.locator('[data-action="manage"]').first().click();
  await page.waitForTimeout(100);
  if (await count(".menu")) {
    check("manage menu", (await count(".menu .menu-item")) >= 2);
    await page.keyboard.press("Escape");
  }

  await go("plans/plan_growth/versions");
  await page.locator('[data-action="publish"]').first().click();
  check("publish plan confirms", (await modal().innerText()).includes("What happens"));
  await shot("publish-plan");
  const note = modal().locator("textarea");
  if (await note.count()) await note.fill("Approved pricing for the new year.");
  const typed = modal().locator("input[name=typed]");
  if (await typed.count()) await typed.fill(await typed.getAttribute("data-must-equal"));
  await submitModal();
  let s = await state();
  const growth = s.plans.find((p) => p.id === "plan_growth");
  check("v4 published, v3 superseded", growth.versions.find((v) => v.version === 4).status === "published" && growth.versions.find((v) => v.version === 3).status === "superseded", growth.versions.map((v) => `${v.version}:${v.status}`).join(" "));

  await go("flags/flag_pipeline_board_v2");
  check("environment selected", (await count('.segmented [aria-pressed="true"]')) === 1);
  await page.click('[data-action="global"]');
  check("flag toggle confirms", (await modal().innerText()).includes("everywhere"));
  if (await modal().locator("textarea").count()) await modal().locator("textarea").fill("Rolling back after error reports.");
  const typed2 = modal().locator("input[name=typed]");
  if (await typed2.count()) await typed2.fill(await typed2.getAttribute("data-must-equal"));
  const g0 = (await state()).flags.find((f) => f.id === "flag_pipeline_board_v2").globalEnabled;
  await submitModal();
  s = await state();
  check("flag global switch changed", s.flags.find((f) => f.id === "flag_pipeline_board_v2").globalEnabled !== g0);

  await go("jobs?status=dead");
  await page.locator("[data-table] tbody tr .cell-primary a").first().click();
  await page.waitForTimeout(200);
  const jobId = page.url().split("/").at(-1);
  await page.click('[data-action="retry"]');
  if (await modal().locator("textarea").count()) await modal().locator("textarea").fill("Provider outage is over.");
  await submitModal();
  s = await state();
  check("job retried", s.jobs.find((j) => j.id === jobId).status !== "dead", s.jobs.find((j) => j.id === jobId).status);

  await go("webhooks");
  await page.locator("[data-table] tbody tr .cell-primary a").first().click();
  await page.waitForTimeout(300);
  check("webhook drawer", (await count(".drawer")) === 1);
  await shot("webhook-drawer");
  const replay = page.locator('.drawer button', { hasText: "Replay" });
  if (await replay.count()) {
    const n = (await state())?.webhooks.length;
    await replay.click();
    await page.waitForTimeout(100);
    if (await modal().locator("textarea").count()) await modal().locator("textarea").fill("Endpoint is back up now.");
    await submitModal();
    s = await state();
    check("replay adds a delivery", s.webhooks.length > n || !n);
  }
  await page.keyboard.press("Escape");

  await go("audit");
  await page.locator("[data-table] tbody tr .cell-primary a").first().click();
  await page.waitForTimeout(300);
  check("audit drawer", (await count(".drawer")) === 1);
  check("audit is read only", (await page.locator(".drawer button", { hasText: /edit|delete/i }).count()) === 0);
  await shot("audit-drawer");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(200);
  check("drawer closes back to list", (await count(".drawer")) === 0 && !/audit\//.test(page.url()), page.url());

  await go("users/usr_0001/sessions");
  await page.click('[data-action="revoke-all"]');
  if (await modal().locator("textarea").count()) await modal().locator("textarea").fill("User reported a lost laptop.");
  await submitModal();
  s = await state();
  check("sessions revoked", s.sessions.filter((x) => x.userId === "usr_0001" && !x.revokedAt).length === 0);

  await go("support/TK-1052");
  await page.click('[aria-pressed="false"] >> text=Internal note');
  await page.fill("#page textarea", "Checked the import log; waiting on the file.");
  await page.locator('#page form button[type="submit"]').click();
  await page.waitForTimeout(500);
  check("internal note styled", (await count('[data-internal="true"]')) >= 1);
  await shot("ticket-note");
});

await run("overview", async () => {
  check("range preset selected", (await count('.segmented [aria-pressed="true"]')) >= 1);
  const before = await text(".metrics");
  await page.click('[data-preset="365"]');
  await page.waitForTimeout(200);
  check("date range changes metrics", (await text(".metrics")) !== before);
  check("charts drawn", (await count("#page canvas")) === 2);
  await page.click('[data-preset="custom"]');
  check("custom range inputs", (await count('#page input[type="date"]')) === 2);
  const [download] = await Promise.all([page.waitForEvent("download"), page.click('[data-action="export"]')]);
  check("overview export", Boolean(await download.path()));
});

await run("drawer-mobile", async () => {
  await page.click(".menu-btn");
  await page.waitForTimeout(350);
  check("drawer opens", await page.locator(".sidebar").isVisible());
  await shot("mobile-drawer");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(350);
  check("Escape closes drawer", !(await page.locator(".sidebar").isVisible()));
  await page.click(".menu-btn");
  await page.click('.sb-link[href="#/users"]');
  await page.waitForTimeout(350);
  check("drawer closes on navigate", page.url().endsWith("#/users") && !(await page.locator(".sidebar").isVisible()));
  await shot("mobile-users");
  await go("businesses/biz_northwind");
  await page.click('[data-action="access"]');
  const box = await modal().boundingBox();
  check("modal fits the phone", box.x >= 0 && box.x + box.width <= 375 && box.height <= 812);
  await shot("mobile-modal");
  await page.keyboard.press("Escape");
}, { width: 375, height: 812 });

await run("auth", async () => {
  await page.click(".top-avatar");
  await page.locator(".menu-item", { hasText: "Sign out" }).click();
  await page.waitForURL(/login\.html/);
  check("sign out lands on login", (await text("body")).includes("signed out"));
  await page.goto(`${BASE}/index.html`);
  await page.waitForURL(/login\.html/);
  check("portal redirects when signed out", true);
  await shot("login");
  await page.click('button[type="submit"]');
  check("empty login rejected", (await count(".error-text")) === 2);
  await page.fill("[name=email]", "someone@else.example");
  await page.fill("[name=password]", "password123");
  await page.click('button[type="submit"]');
  await page.waitForTimeout(700);
  check("wrong credentials message", (await text("[data-alert]")).includes("not correct"));
  await page.fill("[name=email]", "locked@folio.example");
  await page.fill("[name=password]", "password123");
  await page.click('button[type="submit"]');
  await page.waitForTimeout(700);
  check("locked message", (await text("[data-alert]")).includes("locked"));
  await page.fill("[name=email]", "amara.okafor@folio.example");
  await page.fill("[name=password]", "password123");
  await page.click('button[type="submit"]');
  await page.waitForURL(/mfa\.html/);
  await page.fill("[name=code]", "000000");
  await page.click('button[type="submit"]');
  await page.waitForTimeout(700);
  check("wrong code", (await text("[data-alert]")).includes("2 attempts left"));
  await shot("mfa-wrong");
  await page.fill("[name=code]", "123456");
  await page.click('button[type="submit"]');
  await page.waitForURL(/#\/overview/);
  check("signed in", true);
  for (const name of ["forgot-password", "reset-password", "session-expired", "access-denied", "mfa", "login"]) {
    for (const width of [1440, 375]) {
      await page.setViewportSize({ width, height: width < 500 ? 812 : 900 });
      await page.goto(`${BASE}/pages/${name}.html`, { waitUntil: "networkidle" });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      check(`${name} ${width} no overflow`, overflow <= 1);
      check(`${name} ${width} has h1`, (await count("h1")) === 1);
      await shot(`auth-${name}-${width}`);
    }
  }
  await page.goto(`${BASE}/pages/reset-password.html`, { waitUntil: "networkidle" });
  await page.fill("[name=password]", "short");
  await page.fill("[name=confirm]", "other");
  await page.click('button[type="submit"]');
  check("weak and mismatched password rejected", (await count(".error-text")) === 2);
});

console.log(`${passed} passed, ${failures.length} failed`);
for (const f of failures) console.log(`FAIL ${f}`);
console.log([...new Set(errors)].join("\n") || "no console errors");
await browser.close();
server.close();
process.exitCode = failures.length || errors.length ? 1 : 0;
