/**
 * Read models. Every page derives counts, prices and usage through these functions, so a
 * business shows the same plan, members and limits wherever it appears.
 */
import { discountFor, intervalMonths, periodPrice } from "./data/billing.js";
import { ADDONS, ENTITLEMENTS, MODULES } from "./data/catalog.js";
import { hash } from "./data/random.js";
import { store } from "./store.js";
import { addMonths, daysBetween, DEMO_NOW, now } from "./utils/format.js";

const s = () => store.state;
const byId = (list, id) => list.find((item) => item.id === id);

export const business = (id) => byId(s().businesses, id);
export const user = (id) => byId(s().users, id);
export const workspace = (id) => byId(s().workspaces, id);
export const plan = (id) => byId(s().plans, id);
export const provider = (id) => byId(s().providers, id);
export const admin = (id) => byId(s().admins, id);
export const role = (id) => byId(s().roles, id);
export const coupon = (codeOrId) => s().coupons.find((c) => c.id === codeOrId || c.code === codeOrId);
export const subscription = (id) => byId(s().subscriptions, id);
export const subscriptionOf = (businessId) => s().subscriptions.find((sub) => sub.businessId === businessId);
export const moduleByKey = (key) => MODULES.find((m) => m.key === key);
export const moduleAvailability = (key) => s().moduleAvailability[key] ?? moduleByKey(key).availability;

export const workspacesOf = (businessId) => s().workspaces.filter((w) => w.businessId === businessId);
export const membershipsOf = (businessId) => s().memberships.filter((m) => m.businessId === businessId);
export const membershipsOfUser = (userId) => s().memberships.filter((m) => m.userId === userId);
/** People with at least one active membership; this is what the member limit counts. */
export const memberCount = (businessId) => new Set(membershipsOf(businessId).filter((m) => m.status === "active").map((m) => m.userId)).size;
export const businessesOfUser = (userId) => [...new Set(membershipsOfUser(userId).map((m) => m.businessId))].map(business);
export const ownerOf = (businessId) => user(business(businessId).ownerUserId);

export const currentVersion = (p) => [...p.versions].reverse().find((v) => v.status === "published") ?? p.versions.at(-1);
export const draftVersion = (p) => p.versions.find((v) => v.status === "draft");
export const versionOf = (planId, number) => plan(planId).versions.find((v) => v.version === number);
export const subscribersOf = (planId, version) => s().subscriptions.filter((sub) => sub.planId === planId && (!version || sub.planVersion === version) && !["canceled", "expired"].includes(sub.status));
export const planLabel = (sub) => `${plan(sub.planId).name} v${sub.planVersion}`;

/** Limits and features a subscription grants: its pinned plan version plus add-ons. */
export function entitlementsFor(sub) {
  const values = { ...versionOf(sub.planId, sub.planVersion).entitlements };
  for (const id of sub.addons) {
    for (const [key, extra] of Object.entries(ADDONS.find((a) => a.id === id).grants)) {
      if (typeof extra === "boolean") values[key] = extra;
      else if (values[key] !== "unlimited") values[key] += extra;
    }
  }
  return values;
}

export function usageOf(businessId) {
  const sub = subscriptionOf(businessId);
  const limits = entitlementsFor(sub);
  const spaces = workspacesOf(businessId);
  const members = memberCount(businessId);
  const share = (key, min, max) => (min + (hash(`${businessId}.${key}`) % (max - min))) / 100;
  const of = (key, fallback, min, max) => {
    const limit = limits[key];
    if (limit === 0) return 0;
    return Math.round((limit === "unlimited" ? fallback : limit) * share(key, min, max));
  };
  return {
    members,
    workspaces: spaces.length,
    contacts: spaces.reduce((total, w) => total + w.records.contacts, 0),
    pipelines: limits.pipelines === "unlimited" ? 4 + (hash(businessId) % 9) : Math.max(1, of("pipelines", 4, 30, 90)),
    storage_gb: of("storage_gb", 400, 8, 94),
    email_sends: of("email_sends", 40000, 10, 97),
    automation_runs: of("automation_runs", 60000, 5, 80),
    ai_credits: of("ai_credits", 1000, 5, 80),
  };
}

/** Usage rows for the limits a plan sets, with how full each one is. */
export function usageRows(businessId) {
  const limits = entitlementsFor(subscriptionOf(businessId));
  const usage = usageOf(businessId);
  return ENTITLEMENTS.filter((e) => e.group === "limits").map((e) => {
    const limit = limits[e.key];
    const used = usage[e.key];
    const ratio = limit === "unlimited" || limit === 0 ? 0 : used / limit;
    return { ...e, limit, used, ratio, tone: ratio > 1 ? "danger" : ratio >= 0.85 ? "warning" : "primary" };
  });
}

const RECURRING = ["active", "past_due"];

/** Monthly value of a subscription at a moment in time, after any coupon still in force. */
export function mrrAt(sub, at = now()) {
  if (!sub.paidStartAt || new Date(sub.paidStartAt) > at) return 0;
  if (sub.endedAt && new Date(sub.endedAt) <= at) return 0;
  const step = intervalMonths(sub.interval);
  let months = 0;
  while (new Date(addMonths(sub.paidStartAt, months + step)) <= at) months += step;
  const price = periodPrice(s().plans, sub);
  return (price - discountFor(coupon(sub.couponCode), price, months)) / step;
}

/** Current monthly recurring revenue: only subscriptions that are active or past due count. */
export const mrrOf = (sub) => (RECURRING.includes(sub.status) ? mrrAt(sub) : 0);
export const totalMrr = () => Math.round(s().subscriptions.reduce((total, sub) => total + mrrOf(sub), 0));

/** Month-end values for the last `count` months; the final point is today. */
export function monthlySeries(count = 12) {
  const points = [];
  for (let i = count - 1; i >= 0; i -= 1) {
    const at = i === 0 ? now() : new Date(Date.UTC(DEMO_NOW.getUTCFullYear(), DEMO_NOW.getUTCMonth() - i + 1, 0, 23, 59));
    const start = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), 1));
    const within = (iso) => iso && new Date(iso) >= start && new Date(iso) <= at;
    const mrr = i === 0 ? totalMrr() : Math.round(s().subscriptions.reduce((total, sub) => total + mrrAt(sub, at), 0));
    points.push({
      at: at.toISOString(),
      mrr,
      newBusinesses: s().businesses.filter((b) => within(b.registeredAt)).length,
      lost: s().subscriptions.filter((sub) => ["canceled", "expired"].includes(sub.status) && within(sub.endedAt)).length,
      total: s().businesses.filter((b) => new Date(b.registeredAt) <= at).length,
    });
  }
  return points;
}

export const invoicesOf = (businessId) => s().invoices.filter((i) => i.businessId === businessId);
export const transactionsOf = (businessId) => s().transactions.filter((t) => t.businessId === businessId);
export const failedInvoices = () => s().invoices.filter((i) => i.status === "open");

export const redemptionsOf = (code) => s().subscriptions.filter((sub) => sub.couponCode === code);
export function couponStatus(c) {
  const at = now().toISOString().slice(0, 10);
  if (c.status === "disabled") return "disabled";
  if (c.validTo < at) return "expired";
  if (c.validFrom > at) return "scheduled";
  if (c.maxRedemptions && redemptionsOf(c.code).length >= c.maxRedemptions) return "exhausted";
  return "active";
}
export const couponValue = (c) => (c.type === "percent" ? `${c.value}% off` : `$${c.value} off`);
export const couponDuration = (c) => (c.duration === "once" ? "First invoice" : c.duration === "forever" ? "Every invoice" : `First ${c.months} months`);

/** Whether a flag is on for one business. Kill switch, then environment, then targets, then rollout. */
export function flagEnabledFor(flag, businessId, environment = "production") {
  const config = flag.environments[environment];
  if (!flag.globalEnabled || !config.enabled) return false;
  const target = flag.targets.find((t) => t.businessId === businessId);
  if (target) return target.mode === "include";
  return hash(`${flag.key}:${businessId}`) % 100 < config.rollout;
}
export const flagAudience = (flag, environment = "production") => s().businesses.filter((b) => b.status === "active" && flagEnabledFor(flag, b.id, environment));

export const connectionsOfProvider = (providerId) => s().connections.filter((c) => c.providerId === providerId);
export const connectionsOf = (businessId) => s().connections.filter((c) => c.businessId === businessId);
export const connectedBusinessCount = (providerId) => {
  if (providerId === "prv_stripe") return s().subscriptions.filter((sub) => sub.paidStartAt && !["canceled"].includes(sub.status)).length;
  return new Set(connectionsOfProvider(providerId).map((c) => c.businessId)).size;
};

export const auditFor = (businessId) => s().audit.filter((e) => e.businessId === businessId);

export const openIncidents = () => s().incidents.filter((i) => i.status !== "resolved");

export function systemStatus() {
  const outage = s().services.filter((x) => x.status === "outage");
  const degraded = s().services.filter((x) => x.status === "degraded");
  if (s().settings.maintenance.enabled) return { tone: "info", label: "Maintenance mode", short: "Maintenance" };
  if (outage.length) return { tone: "danger", label: `${outage[0].name} is down`, short: "Outage" };
  if (degraded.length) return { tone: "warning", label: `${degraded[0].name} degraded`, short: "Degraded" };
  return { tone: "success", label: "All systems operational", short: "Operational" };
}

export const trialsEnding = (days = 7) => s().subscriptions.filter((sub) => sub.status === "trialing" && daysBetween(now(), sub.trialEndsAt) <= days);

/** Things an operator should look at, most urgent first. */
export function alerts() {
  const out = [];
  const add = (tone, icon, title, detail, href, permission) => out.push({ tone, icon, title, detail, href, permission });
  for (const incident of openIncidents()) add("danger", "triangle-alert", incident.title, `Incident ${incident.id}, ${incident.status}`, "#/health", "operations.view");
  const dead = s().jobs.filter((j) => j.status === "dead").length;
  if (dead) add("danger", "octagon-x", `${dead} dead-letter ${dead === 1 ? "job" : "jobs"}`, "Out of retries; needs a person", "#/jobs?status=dead", "operations.view");
  const pastDue = s().subscriptions.filter((sub) => sub.status === "past_due");
  if (pastDue.length) add("warning", "credit-card", `${pastDue.length} past-due ${pastDue.length === 1 ? "subscription" : "subscriptions"}`, `$${Math.round(failedInvoices().reduce((t, i) => t + i.amount, 0))} unpaid`, "#/billing/failed", "billing.view");
  const pending = s().accessRequests.filter((r) => r.status === "pending_approval").length;
  if (pending) add("info", "key-round", `${pending} support access ${pending === 1 ? "request" : "requests"} pending`, "Waiting for the business owner", "#/support/access", "support.view");
  const unassigned = s().tickets.filter((t) => !t.assigneeId && !["solved", "closed"].includes(t.status)).length;
  if (unassigned) add("info", "life-buoy", `${unassigned} unassigned ${unassigned === 1 ? "ticket" : "tickets"}`, "Assign an owner", "#/support", "support.view");
  const trials = trialsEnding(3).length;
  if (trials) add("info", "hourglass", `${trials} ${trials === 1 ? "trial ends" : "trials end"} within 3 days`, "Review before they lapse", "#/subscriptions?status=trialing", "subscriptions.view");
  return out;
}
