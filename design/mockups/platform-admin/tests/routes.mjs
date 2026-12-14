// Visits every route, reports console errors, broken text and overflow, and screenshots each page.
// Usage: node design/mockups/platform-admin/tests/routes.mjs [width] [route,route]
import { chromium, outputDir, serve } from "./lib.mjs";

const server = await serve();
const BASE = server.base;
const width = Number(process.argv[2] ?? 1440);
const only = process.argv[3];
const out = outputDir(`routes-${width}`);

const ROUTES = [
  "overview", "account", "account/preferences",
  "businesses", "businesses/biz_northwind", "businesses/biz_northwind/workspaces", "businesses/biz_northwind/members", "businesses/biz_northwind/subscription", "businesses/biz_northwind/usage", "businesses/biz_northwind/integrations", "businesses/biz_northwind/activity", "businesses/biz_redwood",
  "users", "users/usr_0001", "users/usr_0001/memberships", "users/usr_0001/sessions", "users/usr_0001/security", "users/usr_0001/audit",
  "plans", "plans/compare", "plans/new", "plans/plan_growth", "plans/plan_growth/versions", "plans/plan_growth/subscribers", "plans/plan_growth/edit",
  "subscriptions", "subscriptions/sub_copperfield", "billing", "billing/invoices", "billing/invoices/inv_1001", "billing/failed", "billing/refunds",
  "coupons", "coupons/new", "coupons/cpn_launch25", "coupons/cpn_launch25/edit",
  "modules", "modules/communication", "flags", "flags/flag_pipeline_board_v2",
  "integrations", "integrations/prv_meta", "integrations/prv_meta/webhooks", "integrations/prv_meta/connections", "integrations/prv_meta/logs", "integrations/prv_tiktok",
  "email-templates", "email-templates/tpl_trial_ending", "announcements", "announcements/new", "announcements/ann_2", "announcements/ann_4/edit",
  "health", "jobs", "jobs/job_048210", "webhooks", "webhooks/whk_090500", "support", "support/TK-1052", "support/access", "support/access/SA-214",
  "admins", "admins/roles", "admins/sessions", "admins/roles/role_support", "admins/roles/new", "admins/adm_devon",
  "audit", "audit/aud_20050", "settings", "settings/security", "settings/retention", "settings/maintenance", "settings/registration", "settings/subscriptions", "settings/email", "settings/notifications", "settings/branding",
  "nowhere",
].filter((r) => !only || only.split(",").some((o) => r === o || r.startsWith(`${o}/`)));

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width, height: width < 500 ? 812 : 900 } });
const problems = [];
let route = "";
page.on("console", (m) => { if (m.type() === "error" || m.type() === "warning") problems.push(`${route}: console ${m.type()}: ${m.text()}`); });
page.on("pageerror", (e) => problems.push(`${route}: page error: ${e.message}`));
page.on("requestfailed", (r) => problems.push(`${route}: request failed: ${r.url()}`));
page.on("response", (r) => { if (r.status() >= 400) problems.push(`${route}: HTTP ${r.status()} ${r.url()}`); });

await page.goto(`${BASE}/index.html`, { waitUntil: "networkidle" });
for (route of ROUTES) {
  await page.evaluate((r) => { location.hash = `#/${r}`; }, route);
  await page.waitForTimeout(route === "nowhere" ? 100 : 250);
  const info = await page.evaluate(() => {
    const text = document.body.innerText;
    const bad = text.match(/.{0,30}(undefined|NaN|\[object|Invalid Date|\bnull\b).{0,30}/g);
    const doc = document.documentElement;
    const wide = [];
    if (doc.scrollWidth > doc.clientWidth + 1) {
      for (const el of document.querySelectorAll("body *")) {
        const r = el.getBoundingClientRect();
        if (r.right > doc.clientWidth + 1 && r.width > 0 && !el.closest(".table-wrap, .tabs, .subnav, .sidebar, .segmented")) wide.push(`${el.tagName}.${String(el.className).slice(0, 40)} ${Math.round(r.right)}`);
      }
    }
    // Panels whose content is wider than they are, outside an intended scroller.
    const clipped = [...document.querySelectorAll(".panel, .metric, .page-head")].filter((el) => el.scrollWidth > el.clientWidth + 2).map((el) => `${el.className} ${el.scrollWidth}>${el.clientWidth} "${el.innerText.slice(0, 30)}"`);
    return { title: document.title, h1: document.querySelector("#page h1, .drawer h2")?.innerText, bad, overflow: doc.scrollWidth - doc.clientWidth, wide: wide.slice(0, 5), clipped: clipped.slice(0, 4) };
  });
  if (info.bad) problems.push(`${route}: bad text ${JSON.stringify(info.bad.slice(0, 3))}`);
  if (info.overflow > 1) problems.push(`${route}: page overflows by ${info.overflow}px ${info.wide.join(" | ")}`);
  if (info.clipped.length) problems.push(`${route}: clipped ${info.clipped.join(" | ")}`);
  if (!info.h1 || (/not found|did not load/i.test(info.h1) && route !== "nowhere")) problems.push(`${route}: heading "${info.h1}"`);
  await page.screenshot({ path: `${out}/${route.replace(/\//g, "__")}.png`, fullPage: !/webhooks\/|audit\//.test(route) });
}
console.log(`${ROUTES.length} routes at ${width}px`);
console.log(problems.length ? [...new Set(problems)].join("\n") : "no problems found");
await browser.close();
server.close();
process.exitCode = problems.length ? 1 : 0;
