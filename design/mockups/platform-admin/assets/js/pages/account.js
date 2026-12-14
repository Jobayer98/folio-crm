/** The signed-in administrator's own profile and preferences. */
import { input, validateForm, switchControl } from "../components/forms.js";
import { confirmAction, perform, toast } from "../components/overlays.js";
import { avatar, badge, button, kv, linkTabs, pageHeader, panel, statusBadge, timeline } from "../components/ui.js";
import { resetDemo } from "../components/demo.js";
import { role } from "../selectors.js";
import { store } from "../store.js";
import { date, dateTime, nowIso, relative, sentence } from "../utils/format.js";
import { html } from "../utils/html.js";

export function accountPage({ params }) {
  const me = store.admin();
  const tab = params.tab === "preferences" ? "preferences" : "profile";
  const sessions = store.state.adminSessions.filter((s) => s.adminId === me.id);
  const mine = store.state.audit.filter((e) => e.actorId === me.id).slice(0, 8);
  const prefs = me.preferences ?? { emailIncidents: true, emailAccess: true, emailDigest: false };

  const profile = () => html`<div class="grid cols-main align-start">
    <div class="stack">
      <form data-form="profile" novalidate>${panel({ title: "Profile", body: html`<div class="form-grid">
        ${input({ name: "name", label: "Full name", required: true, value: me.name, attrs: 'maxlength="80"' })}
        ${input({ name: "title", label: "Job title", value: me.title, attrs: 'maxlength="80"' })}
        ${input({ name: "email", label: "Work email", type: "email", value: me.email, attrs: "readonly", hint: "Changing it needs another Super Admin.", className: "full" })}
      </div>`, footer: html`<button type="submit" class="btn btn-primary">Save profile</button>` })}</form>
      ${panel({ title: "My recent actions", body: timeline(mine.map((e) => ({ icon: "scroll-text", title: sentence(e.action.replace(".", ": ")), meta: `${dateTime(e.at)} · ${e.resourceId}` }))) })}
    </div>
    <div class="stack">
      ${panel({ title: "Security", body: kv([["Role", role(me.roleId).name], ["MFA", me.mfaEnabled ? badge("On", "success", "shield-check") : badge("Off", "warning")], ["Status", statusBadge("admin", me.status)], ["Admin since", date(me.createdAt)]]), footer: button({ label: "Change password", size: "sm", href: "pages/reset-password.html?from=account" }) })}
      ${panel({ title: "My sessions", flush: true, body: html`<ul class="list">${sessions.map((s, i) => html`<li><span class="grow"><span class="medium">${s.browser} on ${s.device}</span><span class="xsmall muted block">${s.location} · ${relative(s.lastSeenAt)}</span></span>${i === 0 ? badge("This session", "info") : button({ label: "Revoke", size: "sm", action: "revoke", arg: s.id })}</li>`)}</ul>` })}
    </div>
  </div>`;

  const preferences = () => html`<form data-form="preferences" novalidate>${panel({ title: "Email me about", body: html`<div class="stack">${[["emailIncidents", "Incidents", "When an incident opens or resolves"], ["emailAccess", "Support access decisions", "When an owner approves or denies my request"], ["emailDigest", "Weekly summary", "Every Monday morning"]].map(([key, label, detail]) => html`<div class="row between"><div><div class="medium small">${label}</div><div class="xsmall muted">${detail}</div></div>${switchControl({ name: key, label, checked: prefs[key] })}</div>`)}</div>`, footer: html`<button type="submit" class="btn btn-primary">Save preferences</button>` })}</form>
    ${panel({ title: "Demo data", body: html`<p class="small secondary">Changes are kept in this browser only. Resetting restores the original mock data.</p>`, footer: button({ label: "Reset demo data", icon: "rotate-ccw", variant: "danger-soft", action: "reset" }) })}`;

  return {
    title: tab === "profile" ? "My profile" : "Account settings",
    crumbs: [["Account", "#/account"], [tab === "profile" ? "Profile" : "Settings"]],
    html: html`${pageHeader({ leading: avatar(me.name, { size: "lg" }), title: me.name, description: me.email })}
      ${linkTabs([{ id: "profile", label: "Profile", href: "#/account" }, { id: "preferences", label: "Account settings", href: "#/account/preferences" }], tab, "Account sections")}
      ${tab === "profile" ? profile() : preferences()}`,
    mount: (root) => {
      root.querySelector('[data-form="profile"]')?.addEventListener("submit", (event) => {
        event.preventDefault();
        const values = validateForm(event.target);
        if (!values) return;
        perform(() => store.update((state) => {
          Object.assign(state.admins.find((a) => a.id === me.id), { name: values.name, title: values.title });
          store.audit({ action: "admin.profile_updated", resourceType: "admin", resourceId: me.id, before: { name: me.name }, after: { name: values.name } });
        }), "Profile saved");
      });
      root.querySelector('[data-form="preferences"]')?.addEventListener("submit", (event) => {
        event.preventDefault();
        const values = validateForm(event.target);
        perform(() => store.update((state) => {
          state.admins.find((a) => a.id === me.id).preferences = values;
        }), "Preferences saved");
      });
    },
    actions: {
      reset: resetDemo,
      revoke: (id) => confirmAction({
        title: "Revoke this session?", confirmLabel: "Revoke", danger: true, impact: ["That device is signed out of the admin portal."],
        onConfirm: () => {
          store.update((state) => {
            state.adminSessions = state.adminSessions.filter((s) => s.id !== id);
            store.audit({ action: "admin.session_revoked", resourceType: "admin", resourceId: me.id, at: nowIso() });
          });
          toast("Session revoked");
        },
      }),
    },
  };
}
