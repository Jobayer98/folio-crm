/**
 * Platform settings. Ordinary changes save directly; security-sensitive ones ask for a reason;
 * destructive ones also ask the person to type what they are about to do.
 */
import { input, radioCards, select, switchControl, textarea, validateForm } from "../components/forms.js";
import { confirmAction, perform, toast } from "../components/overlays.js";
import { badge, button, callout, pageHeader, panel } from "../components/ui.js";
import { store } from "../store.js";
import { nowIso, sentence } from "../utils/format.js";
import { html, raw } from "../utils/html.js";

const sw = (name, label, detail, checked, attrs) => html`<div class="row between setting-row"><div><div class="medium small">${label}</div><div class="xsmall muted">${detail}</div></div>${switchControl({ name, label, checked, attrs })}</div>`;
const num = (name, label, value, suffix, min, max, extra = {}) => input({ name, label, type: "number", required: true, value, suffix, attrs: `min="${min}" max="${max}" step="1"`, ...extra });
const zones = ["UTC", "America/New_York", "Europe/London", "Europe/Berlin", "Asia/Kolkata", "Asia/Singapore", "Australia/Sydney"];

const SECTIONS = {
  general: {
    title: "General", level: "ordinary", description: "Names and defaults shown across the platform.",
    body: (v, lock) => html`<div class="form-grid">
      ${input({ name: "platformName", label: "Platform name", required: true, value: v.platformName, attrs: `maxlength="60" ${lock}` })}
      ${input({ name: "supportEmail", label: "Support email", type: "email", required: true, value: v.supportEmail, attrs: lock })}
      ${select({ name: "defaultTimezone", label: "Default time zone", required: true, options: zones.map((z) => [z, z]), value: v.defaultTimezone, attrs: lock })}
      ${select({ name: "defaultCurrency", label: "Billing currency", required: true, options: [["USD", "US dollar"], ["EUR", "Euro"], ["GBP", "Pound sterling"]], value: v.defaultCurrency, attrs: lock })}
      ${input({ name: "statusPageUrl", label: "Status page address", type: "url", value: v.statusPageUrl, className: "full", attrs: lock })}</div>`,
  },
  branding: {
    title: "Branding", level: "ordinary", description: "Used in system emails and sign-in pages. The logo mark is part of the product and is not configurable here.",
    body: (v, lock) => html`<div class="form-grid">
      ${input({ name: "productName", label: "Product name", required: true, value: v.productName, attrs: `maxlength="40" ${lock}` })}
      ${input({ name: "accentColor", label: "Accent color", required: true, value: v.accentColor, hint: "A six-digit hex value.", attrs: `pattern="#[0-9a-fA-F]{6}" data-pattern-message="Use a value like #2563eb." ${lock}` })}
      ${textarea({ name: "emailFooter", label: "Email footer", required: true, value: v.emailFooter, rows: 2, className: "full", attrs: `maxlength="200" ${lock}` })}</div>
      ${sw("showPoweredBy", "Show “Powered by Folio” on public pages", "Lead forms and landing pages.", v.showPoweredBy, lock)}`,
  },
  security: {
    title: "Authentication & security", level: "sensitive", description: "Sign-in rules for administrators and users. Changes can lock people out.",
    body: (v, lock) => html`<div class="section-title">Platform administrators</div>
      ${sw("adminMfaRequired", "Require MFA for administrators", "Turning this off weakens the most privileged accounts.", v.adminMfaRequired, lock)}
      <div class="form-grid">${num("adminSessionHours", "Session length", v.adminSessionHours, "hours", 1, 24)}${num("adminIdleMinutes", "Sign out when idle after", v.adminIdleMinutes, "minutes", 5, 240)}
        ${textarea({ name: "ipAllowlist", label: "Allowed networks for the admin portal", value: v.ipAllowlist, rows: 2, className: "full", hint: "One CIDR range per line. Empty allows any network.", attrs: lock })}</div>
      <div class="section-title">Users</div>
      <div class="form-grid">${num("userPasswordMinLength", "Minimum password length", v.userPasswordMinLength, "characters", 8, 128)}${num("userSessionDays", "Stay signed in for", v.userSessionDays, "days", 1, 90)}${num("lockoutAttempts", "Lock after failed attempts", v.lockoutAttempts, "attempts", 3, 20)}</div>`,
  },
  registration: {
    title: "Registration policy", level: "sensitive", description: "Who may create a new business. Administrator accounts are never self-registered.",
    body: (v, lock) => html`${radioCards({ name: "mode", legend: "New businesses", required: true, value: v.mode, options: [["open", "Open", "Anyone with a verified email"], ["invite", "Invitation only", "Existing members can still be invited"], ["closed", "Closed", "No new businesses"]] })}
      ${sw("requireEmailVerification", "Require a verified email", "Before a workspace can be created.", v.requireEmailVerification, lock)}
      ${sw("blockDisposableEmail", "Block disposable email domains", "Uses the list below.", v.blockDisposableEmail, lock)}
      <div class="form-grid">${textarea({ name: "blockedDomains", label: "Blocked domains", value: v.blockedDomains, rows: 3, className: "full", hint: "One per line.", attrs: lock })}${num("workspacesPerUser", "Workspaces one user may create", v.workspacesPerUser, "", 1, 50)}</div>`,
  },
  subscriptions: {
    title: "Subscription defaults", level: "ordinary", description: "Applied to new subscriptions. Existing ones are unchanged.",
    body: (v, lock) => html`<div class="form-grid">
      ${select({ name: "defaultPlanId", label: "Default plan for new businesses", required: true, options: store.state.plans.filter((p) => p.status === "active").map((p) => [p.id, p.name]), value: v.defaultPlanId, attrs: lock })}
      ${num("trialDays", "Default trial length", v.trialDays, "days", 0, 90)}
      ${num("gracePeriodDays", "Grace period after a failed payment", v.gracePeriodDays, "days", 0, 60)}
      ${input({ name: "retrySchedule", label: "Retry failed payments on days", required: true, value: v.retrySchedule, hint: "Days after the failure, comma separated.", attrs: `pattern="\\s*\\d+(\\s*,\\s*\\d+)*\\s*" data-pattern-message="Use numbers separated by commas, like 3, 5, 7." ${lock}` })}</div>
      ${radioCards({ name: "cancelBehaviour", legend: "When a business cancels", required: true, value: v.cancelBehaviour, options: [["period_end", "At period end", "Keeps access they paid for"], ["immediately", "Immediately", "Access stops at once"]] })}`,
  },
  email: {
    title: "Email configuration", level: "sensitive", description: "Where system email comes from. A wrong value stops verification and reset messages.",
    body: (v, lock) => html`<div class="form-grid">
      ${input({ name: "senderName", label: "Sender name", required: true, value: v.senderName, attrs: `maxlength="60" ${lock}` })}
      ${input({ name: "senderAddress", label: "Sender address", type: "email", required: true, value: v.senderAddress, attrs: lock })}
      ${input({ name: "replyTo", label: "Reply-to address", type: "email", required: true, value: v.replyTo, attrs: lock })}
      ${select({ name: "providerId", label: "Delivery provider", required: true, options: store.state.providers.filter((p) => p.category.startsWith("Email delivery") && p.status !== "not_configured").map((p) => [p.id, `${p.name}${p.status === "disabled" ? " (disabled)" : ""}`]), value: v.providerId, attrs: lock })}</div>`,
  },
  notifications: {
    title: "Notification preferences", level: "ordinary", description: "What the platform tells administrators about.",
    body: (v, lock) => html`${[["paymentFailed", "Failed payments", "Each time a charge fails"], ["newBusiness", "New businesses", "Each registration"], ["suspensionChanges", "Suspensions", "When a business is suspended or reactivated"], ["incident", "Incidents", "Opened and resolved"], ["deadLetter", "Dead-letter jobs", "When a job runs out of retries"], ["weeklySummary", "Weekly summary", "Monday morning"]].map(([key, label, detail]) => sw(key, label, detail, v[key], lock))}`,
  },
  retention: {
    title: "Data retention", level: "destructive", description: "How long operational data is kept. Shortening a period deletes data permanently at the next purge.",
    body: (v, lock) => html`${callout("warning", "triangle-alert", html`<span class="small">These values are placeholders. Legal retention periods and the workspace erasure waiting period are <strong>not decided</strong>.</span>`)}
      <div class="form-grid">${num("auditLogDays", "Audit log", v.auditLogDays, "days", 90, 3650)}${num("webhookPayloadDays", "Webhook payloads", v.webhookPayloadDays, "days", 1, 365)}${num("completedJobHours", "Completed job records", v.completedJobHours, "hours", 1, 720)}${num("deletedWorkspaceDays", "Deleted workspace before erasure", v.deletedWorkspaceDays, "days", 1, 180)}</div>`,
  },
  maintenance: {
    title: "Maintenance mode", level: "destructive", description: "Puts the CRM into maintenance for every business at once.",
    body: (v, lock) => html`${sw("enabled", "Maintenance mode", v.enabled ? "On now: every business sees the maintenance notice." : "Off. Businesses are working normally.", v.enabled, lock)}
      ${sw("readOnly", "Keep the CRM readable", "Members can look but not change. Off shows a maintenance page instead.", v.readOnly, lock)}
      <div class="form-grid">${textarea({ name: "message", label: "Message shown to members", required: true, value: v.message, rows: 2, className: "full", attrs: `maxlength="200" ${lock}` })}
        ${input({ name: "startsAt", label: "Planned start (UTC)", type: "datetime-local", value: v.startsAt, attrs: lock })}${input({ name: "endsAt", label: "Planned end (UTC)", type: "datetime-local", value: v.endsAt, attrs: lock })}</div>`,
  },
};

const LEVELS = { sensitive: ["Security-sensitive", "warning", "shield-alert"], destructive: ["Destructive", "danger", "triangle-alert"] };

export function settingsPage({ params }) {
  const key = SECTIONS[params.section] ? params.section : "general";
  const section = SECTIONS[key];
  const values = store.state.settings[key];
  const permission = section.level === "ordinary" ? "settings.manage" : "settings.security";
  const allowed = store.can(permission);
  const lock = allowed ? "" : "disabled";

  const nav = (level, label) => html`<span class="sep">${label}</span>${Object.entries(SECTIONS).filter(([, s]) => s.level === level).map(([id, s]) => html`<a href="#/settings/${id}" ${id === key ? raw('aria-current="page"') : ""}>${s.title}</a>`)}`;

  const save = (next, reason) => perform(() => store.update((state) => {
    const before = {};
    const after = {};
    for (const [k, v] of Object.entries(next)) {
      if (state.settings[key][k] !== v) {
        before[k] = state.settings[key][k];
        after[k] = v;
      }
    }
    Object.assign(state.settings[key], next);
    store.audit({ action: "settings.updated", resourceType: "settings", resourceId: key, reason, before, after });
  }), "Settings saved", section.title);

  return {
    title: `${section.title} settings`,
    crumbs: [["Platform Settings", "#/settings"], [section.title]],
    html: html`${pageHeader({ title: "Platform Settings", description: "Settings that apply to every business." })}
      <div class="split">
        <nav class="subnav" aria-label="Settings sections">${nav("ordinary", "Ordinary")}${nav("sensitive", "Security-sensitive")}${nav("destructive", "Destructive")}</nav>
        <div class="stack settings-col">
          ${allowed ? "" : callout("neutral", "lock", html`<span class="small">Your role can view these settings but not change them.</span>`)}
          <form novalidate>
            ${panel({ title: section.title, description: section.description, actions: LEVELS[section.level] ? badge(...LEVELS[section.level]) : "", className: section.level === "destructive" ? "danger-zone" : "",
              body: html`<fieldset class="bare stack" ${allowed ? "" : raw("disabled")}>${section.body(values, lock)}</fieldset>`,
              footer: html`<span class="lead" data-dirty>No unsaved changes</span>${button({ label: "Discard", action: "discard" })}<button type="submit" class="btn ${section.level === "destructive" ? "btn-danger" : "btn-primary"}" ${allowed ? "" : raw('aria-disabled="true" data-tip="Your role does not allow this"')}>Save ${section.title.toLowerCase()}</button>` })}
          </form>
        </div>
      </div>`,
    mount: (root) => {
      const form = root.querySelector("form");
      for (const control of form.querySelectorAll('input[type="number"]')) control.disabled = !allowed;
      form.addEventListener("input", () => {
        form.querySelector("[data-dirty]").textContent = "Unsaved changes";
      });
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        if (!allowed) return;
        const read = validateForm(form, (v) => ({
          ...(key === "maintenance" && v.startsAt && v.endsAt && v.endsAt <= v.startsAt ? { endsAt: "Must be after the start." } : {}),
        }));
        if (!read) return;
        const next = Object.fromEntries(Object.entries(read).map(([k, v]) => [k, typeof values[k] === "number" ? Number(v) : v]));
        const changed = Object.keys(next).filter((k) => next[k] !== values[k]);
        if (!changed.length) {
          toast("No changes to save", { tone: "info" });
          return;
        }
        if (section.level === "ordinary") {
          save(next, null);
          return;
        }
        const shorter = key === "retention" ? changed.filter((k) => next[k] < values[k]) : [];
        const goingOffline = key === "maintenance" && next.enabled && !values.enabled;
        const destructive = shorter.length > 0 || goingOffline;
        const readable = (k) => sentence(k.replace(/([A-Z])/g, " $1").toLowerCase());
        confirmAction({
          title: goingOffline ? "Turn on maintenance mode?" : `Save ${section.title.toLowerCase()}?`,
          danger: destructive,
          confirmLabel: goingOffline ? "Turn on maintenance" : "Save changes",
          impact: [
            `Changes: ${changed.map(readable).join(", ")}.`,
            ...(shorter.length ? ["Data older than the new periods is deleted permanently at the next purge."] : []),
            ...(goingOffline ? [next.readOnly ? "Every business becomes read-only now." : "Every business sees a maintenance page now."] : []),
            ...(key === "security" && next.adminMfaRequired === false ? ["Administrators will be able to sign in with a password alone."] : []),
            "Recorded in the audit log with your reason.",
          ],
          reason: { placeholder: "Why this changes" },
          typeToConfirm: destructive ? (goingOffline ? "MAINTENANCE" : "DELETE OLDER DATA") : undefined,
          onConfirm: ({ note }) => {
            store.update((state) => {
              if (goingOffline) state.notifications.unshift({ id: `ntf_${Date.parse(nowIso())}`, at: nowIso(), tone: "warning", icon: "construction", title: "Maintenance mode is on", body: "Every business is affected", href: "#/settings/maintenance", read: false });
            });
            save(next, note);
          },
        });
      });
    },
    actions: {
      discard: () => store.emit(),
    },
  };
}

