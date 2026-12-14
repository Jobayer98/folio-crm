/**
 * Platform administrators, their roles and permissions, settings, notifications and the audit log.
 * Platform permissions are unrelated to the CRM's workspace roles (Owner, Admin, Manager, Rep).
 */
import { addDays, DEMO_NOW } from "../utils/format.js";
import { createRandom } from "./random.js";

/** Permission areas shown as rows of the matrix. `sensitive` permissions are marked in the UI. */
export const PERMISSION_AREAS = [
  { area: "Businesses", items: [["businesses.view", "View businesses"], ["businesses.manage", "Edit subscriptions and support access"], ["businesses.suspend", "Suspend and reactivate", true]] },
  { area: "Users", items: [["users.view", "View user directory"], ["users.manage", "Disable, unlock and revoke sessions", true]] },
  { area: "Plans", items: [["plans.view", "View plans"], ["plans.manage", "Create and edit drafts"], ["plans.publish", "Publish and archive", true]] },
  { area: "Subscriptions", items: [["subscriptions.view", "View subscriptions"], ["subscriptions.manage", "Change, extend and cancel", true]] },
  { area: "Billing", items: [["billing.view", "View transactions and invoices"], ["billing.refund", "Refund and retry payments", true]] },
  { area: "Coupons", items: [["coupons.view", "View coupons"], ["coupons.manage", "Create, edit and disable"]] },
  { area: "Modules and flags", items: [["features.view", "View modules and flags"], ["features.manage", "Change availability and rollout", true]] },
  { area: "Integrations", items: [["integrations.view", "View providers"], ["integrations.manage", "Change credentials and webhooks", true]] },
  { area: "Content", items: [["content.view", "View email templates and announcements"], ["content.manage", "Edit and publish"]] },
  { area: "Operations", items: [["operations.view", "View health, jobs and webhooks"], ["operations.manage", "Retry, cancel and replay", true]] },
  { area: "Support", items: [["support.view", "View tickets"], ["support.manage", "Reply, assign and add notes"], ["support.access", "Request temporary access", true]] },
  { area: "Administration", items: [["admins.view", "View administrators and roles"], ["admins.manage", "Invite, suspend and edit roles", true], ["audit.view", "View audit logs"]] },
  { area: "Settings", items: [["settings.view", "View platform settings"], ["settings.manage", "Change ordinary settings"], ["settings.security", "Change security and destructive settings", true]] },
];
export const ALL_PERMISSIONS = PERMISSION_AREAS.flatMap((a) => a.items.map((i) => i[0]));
const VIEWS = ALL_PERMISSIONS.filter((p) => p.endsWith(".view"));

export function seedRoles() {
  const role = (id, name, description, permissions) => ({ id: `role_${id}`, name, description, system: true, locked: id === "super", permissions });
  return [
    role("super", "Super Admin", "Every platform permission. At least one active administrator must hold it.", [...ALL_PERMISSIONS]),
    role("support", "Support Admin", "Helps businesses with accounts and tickets.", [...VIEWS.filter((p) => !["admins.view", "settings.view", "billing.view"].includes(p)), "users.manage", "support.manage", "support.access"]),
    role("billing", "Billing Admin", "Manages plans, subscriptions, payments and coupons.", ["businesses.view", "users.view", "plans.view", "plans.manage", "plans.publish", "subscriptions.view", "subscriptions.manage", "billing.view", "billing.refund", "coupons.view", "coupons.manage", "support.view", "support.manage", "audit.view"]),
    role("operations", "Operations Admin", "Keeps integrations, jobs and webhooks running.", ["businesses.view", "users.view", "features.view", "features.manage", "integrations.view", "integrations.manage", "content.view", "content.manage", "operations.view", "operations.manage", "audit.view"]),
    role("security", "Security Admin", "Controls administrators, sign-in policy and suspensions.", ["businesses.view", "businesses.suspend", "users.view", "users.manage", "operations.view", "admins.view", "admins.manage", "audit.view", "settings.view", "settings.security"]),
    role("readonly", "Read-only Admin", "Can look at everything and change nothing.", [...VIEWS]),
  ];
}

export function seedAdmins() {
  const admin = (id, name, roleId, status, mfaEnabled, lastActiveAt, createdAt, title) => ({ id: `adm_${id}`, name, email: `${name.toLowerCase().replace(/ /g, ".")}@folio.example`, roleId: `role_${roleId}`, status, mfaEnabled, lastActiveAt, createdAt, title });
  return [
    admin("amara", "Amara Okafor", "super", "active", true, "2026-12-14T09:40:00Z", "2025-01-02T09:00:00Z", "Head of platform"),
    admin("devon", "Devon Ashby", "support", "active", true, "2026-12-14T09:24:00Z", "2025-03-10T09:00:00Z", "Support lead"),
    admin("lena", "Lena Hartmann", "billing", "active", true, "2026-12-13T17:02:00Z", "2025-02-18T09:00:00Z", "Finance operations"),
    admin("ravi", "Ravi Menon", "operations", "active", true, "2026-12-14T08:58:00Z", "2025-01-15T09:00:00Z", "Platform engineer"),
    admin("sam", "Sam Whitaker", "security", "active", true, "2026-12-12T11:45:00Z", "2025-06-01T09:00:00Z", "Security engineer"),
    admin("noor", "Noor Haddad", "support", "active", false, "2026-12-13T17:05:00Z", "2026-04-07T09:00:00Z", "Support specialist"),
    admin("theo", "Theo Marsh", "readonly", "suspended", true, "2026-10-02T10:00:00Z", "2025-09-01T09:00:00Z", "Contract analyst"),
    admin("iris", "Iris Calloway", "readonly", "invited", false, null, "2026-12-11T12:00:00Z", "Product analyst"),
  ];
}

export function seedAdminSessions() {
  const s = (n, adminId, device, browser, location, ip, createdAt, lastSeenAt) => ({ id: `ases_${n}`, adminId: `adm_${adminId}`, device, browser, location, ip, createdAt, lastSeenAt });
  return [
    s(1, "amara", "MacBook Pro", "Chrome 141", "London, United Kingdom", "198.51.100.14", "2026-12-14T08:01:00Z", "2026-12-14T09:40:00Z"),
    s(2, "amara", "iPhone", "Safari 19", "London, United Kingdom", "198.51.100.77", "2026-12-12T19:20:00Z", "2026-12-13T07:45:00Z"),
    s(3, "devon", "Windows laptop", "Edge 141", "Austin, United States", "198.51.100.32", "2026-12-14T07:50:00Z", "2026-12-14T09:24:00Z"),
    s(4, "lena", "MacBook Air", "Safari 19", "Berlin, Germany", "198.51.100.58", "2026-12-13T08:30:00Z", "2026-12-13T17:02:00Z"),
    s(5, "ravi", "Linux workstation", "Firefox 144", "Bengaluru, India", "198.51.100.91", "2026-12-14T03:10:00Z", "2026-12-14T08:58:00Z"),
    s(6, "noor", "Windows desktop", "Chrome 141", "Amman, Jordan", "198.51.100.120", "2026-12-13T09:00:00Z", "2026-12-13T17:05:00Z"),
  ];
}

export function seedSettings() {
  return {
    general: { platformName: "Folio CRM", supportEmail: "support@folio.example", defaultTimezone: "UTC", defaultCurrency: "USD", statusPageUrl: "https://status.folio.example" },
    branding: { productName: "Folio", emailFooter: "Folio CRM · You receive this because you have a Folio account.", accentColor: "#2563eb", showPoweredBy: true },
    security: { adminMfaRequired: true, adminSessionHours: 8, adminIdleMinutes: 30, userPasswordMinLength: 12, userSessionDays: 30, lockoutAttempts: 8, ipAllowlist: "198.51.100.0/24" },
    registration: { mode: "open", requireEmailVerification: true, blockDisposableEmail: true, blockedDomains: "mailinator.example\ntempmail.example", workspacesPerUser: 5 },
    subscriptions: { defaultPlanId: "plan_growth", trialDays: 14, gracePeriodDays: 7, retrySchedule: "3, 5, 7", cancelBehaviour: "period_end" },
    email: { senderName: "Folio", senderAddress: "no-reply@folio.example", replyTo: "support@folio.example", providerId: "prv_postmark" },
    notifications: { paymentFailed: true, newBusiness: false, suspensionChanges: true, incident: true, deadLetter: true, weeklySummary: true },
    retention: { auditLogDays: 1095, webhookPayloadDays: 30, completedJobHours: 24, deletedWorkspaceDays: 30 },
    maintenance: { enabled: false, readOnly: true, message: "Folio is undergoing scheduled maintenance. Your data is safe.", startsAt: "", endsAt: "" },
  };
}

export function seedNotifications() {
  const n = (id, at, tone, icon, title, body, href, read = false) => ({ id: `ntf_${id}`, at, tone, icon, title, body, href, read });
  return [
    n(1, "2026-12-14T09:24:00Z", "info", "key-round", "Support access awaiting approval", "SA-214 for Brightlane Marketing", "#/support/access/SA-214"),
    n(2, "2026-12-14T08:05:00Z", "danger", "triangle-alert", "Incident opened", "Delayed Meta lead delivery", "#/health"),
    n(3, "2026-12-14T07:30:00Z", "info", "life-buoy", "New unassigned ticket", "TK-1053 from Vantage Talent Partners", "#/support/TK-1053"),
    n(4, "2026-12-13T22:00:00Z", "warning", "credit-card", "Payment failed", "Nimbus IT Services is past due", "#/subscriptions/sub_nimbus"),
    n(5, "2026-12-12T15:00:00Z", "info", "building-2", "New business registered", "Willow & Co. Accounting started a trial", "#/businesses/biz_willow", true),
  ];
}

export function seedAudit({ admins, businesses, subscriptions, refunds, flags, adminSessions, users }) {
  const rnd = createRandom(8080);
  const entries = [];
  const add = (at, actorId, action, resourceType, resourceId, extra = {}) => {
    const actor = admins.find((a) => a.id === actorId);
    entries.push({
      at, actorId, actorName: actor ? actor.name : actorId === "system" ? "System" : "Business owner",
      actorType: actor ? "admin" : actorId === "system" ? "system" : "business_owner",
      action, resourceType, resourceId, businessId: null, result: "success",
      ip: actor ? (adminSessions.find((s) => s.adminId === actorId)?.ip ?? "198.51.100.200") : actorId === "system" ? "—" : `203.0.113.${rnd.int(2, 250)}`,
      requestId: `req_${rnd.int(0x100000, 0xffffff).toString(16)}${rnd.int(0x100000, 0xffffff).toString(16)}`,
      reason: null, before: null, after: null, metadata: {}, ...extra,
    });
  };

  for (const b of businesses) {
    add(b.registeredAt, "owner", "business.registered", "business", b.id, { businessId: b.id, after: { status: "active" }, metadata: { source: "public registration" } });
    if (b.suspension) add(b.suspension.at, b.suspension.by, "business.suspended", "business", b.id, { businessId: b.id, reason: `${b.suspension.reason}: ${b.suspension.note}`, before: { status: "active" }, after: { status: "suspended" } });
  }
  for (const s of subscriptions) {
    for (const e of s.events) {
      const map = { Paused: "subscription.paused", Canceled: "subscription.canceled", "Became past due": "subscription.past_due" };
      if (map[e.type]) add(e.at, e.type === "Paused" ? "adm_devon" : "system", map[e.type], "subscription", s.id, { businessId: s.businessId, after: { status: s.status }, reason: e.detail });
    }
  }
  for (const r of refunds) add(r.at, r.by, "payment.refunded", "transaction", r.transactionId, { businessId: r.businessId, reason: r.reason, before: { refunded: 0 }, after: { refunded: r.amount } });
  for (const f of flags) for (const h of f.history) add(h.at, admins.find((a) => a.name === h.actor)?.id ?? "system", "feature_flag.updated", "feature_flag", f.id, { reason: h.change, metadata: { key: f.key } });
  add("2025-12-01T09:00:00Z", "adm_amara", "plan.published", "plan", "plan_starter", { before: { version: 1 }, after: { version: 2 } });
  add("2026-04-07T09:00:00Z", "adm_amara", "plan.published", "plan", "plan_growth", { before: { version: 2 }, after: { version: 3 } });
  add("2025-03-01T10:00:00Z", "adm_amara", "plan.archived", "plan", "plan_early", { before: { status: "active" }, after: { status: "archived" } });
  add("2026-09-02T10:00:00Z", "adm_ravi", "provider.secret_rotated", "integration_provider", "prv_google", { before: { secret: "••••1b7d" }, after: { secret: "••••9c2e" } });
  add("2026-12-02T11:30:00Z", "adm_devon", "user.disabled", "user", users.find((u) => u.status === "disabled").id, { reason: "Disabled at the business owner’s request", before: { status: "active" }, after: { status: "disabled" }, metadata: { ticket: "TK-1038" } });
  add("2026-12-11T12:00:00Z", "adm_amara", "admin.invited", "admin", "adm_iris", { after: { role: "Read-only Admin", status: "invited" } });
  add("2026-10-02T10:05:00Z", "adm_sam", "admin.suspended", "admin", "adm_theo", { reason: "Contract ended", before: { status: "active" }, after: { status: "suspended" } });
  add("2026-12-13T17:05:00Z", "owner", "support_access.approved", "support_access", "SA-213", { businessId: "biz_atlas", after: { status: "active" } });
  add("2026-12-14T09:24:00Z", "adm_devon", "support_access.requested", "support_access", "SA-214", { businessId: "biz_brightlane", after: { status: "pending_approval" }, reason: "Check the Meta page subscription" });
  add("2026-12-12T03:14:00Z", "adm_noor", "settings.update", "settings", "security", { result: "denied", metadata: { missingPermission: "settings.security" } });
  for (let day = 0; day < 12; day += 1) {
    for (const id of ["adm_amara", "adm_devon", "adm_ravi"]) {
      if (rnd.chance(0.6)) add(addDays(DEMO_NOW.toISOString(), -day - rnd.next() * 0.4), id, "admin.signed_in", "admin", id, { metadata: { mfa: "totp" } });
    }
  }
  add("2026-12-10T23:02:00Z", "adm_lena", "admin.sign_in_failed", "admin", "adm_lena", { result: "failure", metadata: { cause: "wrong MFA code" } });

  return entries.sort((a, b) => b.at.localeCompare(a.at)).map((e, i, all) => ({ id: `aud_${String(20000 + all.length - i)}`, ...e }));
}
