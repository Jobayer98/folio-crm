/** Platform administrators and their roles. Separate from the CRM's workspace roles. */
import { checkbox, input, select, validateForm } from "../components/forms.js";
import { confirmAction, openModal, perform, toast } from "../components/overlays.js";
import { dataTable } from "../components/table.js";
import { avatar, badge, button, callout, emptyState, identity, kv, linkTabs, metricStrip, notFoundState, pageHeader, panel, statusBadge, statusOptions, timeline, icon } from "../components/ui.js";
import { PERMISSION_AREAS } from "../data/admin.js";
import { admin, role } from "../selectors.js";
import { CURRENT_ADMIN_ID, newId, store } from "../store.js";
import { date, dateTime, nowIso, number, relative, sentence } from "../utils/format.js";
import { html } from "../utils/html.js";

const activeSupers = () => store.state.admins.filter((a) => a.roleId === "role_super" && a.status === "active");
const isLastSuper = (a) => a.roleId === "role_super" && a.status === "active" && activeSupers().length === 1;
const sessionsOf = (adminId) => store.state.adminSessions.filter((s) => s.adminId === adminId);
const roleOptions = () => store.state.roles.map((r) => [r.id, r.name]);

const changeAdmin = (id, mutate, action, extra = {}) => store.update((state) => {
  mutate(state.admins.find((a) => a.id === id), state);
  store.audit({ action, resourceType: "admin", resourceId: id, ...extra });
});

function invite() {
  openModal({
    title: "Invite an administrator",
    description: "Platform administrators are added by invitation only.",
    submitLabel: "Send invitation",
    pendingLabel: "Sending…",
    body: html`${input({ name: "name", label: "Full name", required: true, attrs: 'maxlength="80"' })}
      ${input({ name: "email", label: "Work email", type: "email", required: true, hint: "Must be an @folio.example address." })}
      ${select({ name: "roleId", label: "Role", required: true, placeholder: "Choose a role", options: roleOptions(), hint: "Give the smallest role that covers their work." })}`,
    rules: (v) => ({
      ...(v.email && !v.email.toLowerCase().endsWith("@folio.example") ? { email: "Only @folio.example addresses can be invited." } : {}),
      ...(store.state.admins.some((a) => a.email === v.email.toLowerCase()) ? { email: "This person is already an administrator or invited." } : {}),
    }),
    onSubmit: (v) => {
      const id = newId("adm");
      store.update((state) => {
        state.admins.push({ id, name: v.name, email: v.email.toLowerCase(), roleId: v.roleId, status: "invited", mfaEnabled: false, lastActiveAt: null, createdAt: nowIso(), title: "" });
        store.audit({ action: "admin.invited", resourceType: "admin", resourceId: id, after: { role: role(v.roleId).name } });
      });
      toast("Invitation sent (simulated)", { detail: v.email });
    },
  });
}

function changeRole(id) {
  const a = admin(id);
  if (isLastSuper(a)) {
    toast("This is the last Super Admin", { tone: "danger", detail: "Give another administrator the role first." });
    return;
  }
  openModal({
    title: `Change ${a.name}’s role`,
    submitLabel: "Change role",
    body: html`${select({ name: "roleId", label: "Role", required: true, options: roleOptions(), value: a.roleId })}${callout("warning", "triangle-alert", html`<span class="small">Takes effect on their next request. Their sessions stay signed in.</span>`)}`,
    rules: (v) => (v.roleId === a.roleId ? { roleId: "Choose a different role." } : {}),
    onSubmit: ({ roleId }) => {
      const before = role(a.roleId).name;
      changeAdmin(id, (record) => {
        record.roleId = roleId;
      }, "admin.role_changed", { before: { role: before }, after: { role: role(roleId).name } });
      toast("Role changed", { detail: `${a.name}: ${role(roleId).name}` });
    },
  });
}

function setSuspended(id, suspend) {
  const a = admin(id);
  if (suspend && isLastSuper(a)) {
    toast("This is the last Super Admin", { tone: "danger", detail: "The platform must keep at least one." });
    return;
  }
  confirmAction({
    title: `${suspend ? "Suspend" : "Restore"} ${a.name}?`,
    confirmLabel: suspend ? "Suspend administrator" : "Restore access",
    danger: suspend,
    impact: suspend ? ["They cannot sign in to the admin portal.", `${sessionsOf(id).length} active sessions end now.`] : ["They can sign in again with their role."],
    reason: { placeholder: "Why" },
    onConfirm: ({ note }) => {
      changeAdmin(id, (record, state) => {
        record.status = suspend ? "suspended" : "active";
        if (suspend) state.adminSessions = state.adminSessions.filter((s) => s.adminId !== id);
      }, suspend ? "admin.suspended" : "admin.restored", { reason: note });
      toast(suspend ? `${a.name} suspended` : `${a.name} restored`);
    },
  });
}

function resetMfa(id) {
  const a = admin(id);
  confirmAction({
    title: `Reset MFA for ${a.name}?`,
    danger: true,
    confirmLabel: "Reset MFA",
    impact: ["Their authenticator stops working.", "They must enroll again at their next sign-in.", "Their sessions end."],
    reason: { placeholder: "How you confirmed it is really them" },
    onConfirm: ({ note }) => {
      changeAdmin(id, (record, state) => {
        record.mfaEnabled = false;
        state.adminSessions = state.adminSessions.filter((s) => s.adminId !== id);
      }, "admin.mfa_reset", { reason: note });
      toast("MFA reset");
    },
  });
}

function revokeSession(sessionId) {
  const session = store.state.adminSessions.find((s) => s.id === sessionId);
  const a = admin(session.adminId);
  confirmAction({
    title: "Revoke this session?",
    confirmLabel: "Revoke session",
    danger: true,
    impact: [`${a.name} is signed out of ${session.browser} on ${session.device}.`],
    onConfirm: () => {
      store.update((state) => {
        state.adminSessions = state.adminSessions.filter((s) => s.id !== sessionId);
        store.audit({ action: "admin.session_revoked", resourceType: "admin", resourceId: a.id });
      });
      toast("Session revoked");
    },
  });
}

const resendInvite = (id) => perform(() => changeAdmin(id, () => {}, "admin.invite_resent"), "Invitation sent again", "Simulated: no email leaves this prototype.");

function adminMenu(a) {
  const manage = "admins.manage";
  const self = a.id === CURRENT_ADMIN_ID;
  return [
    { label: "View administrator", icon: "arrow-right", href: `#/admins/${a.id}` },
    a.status === "invited" && { label: "Resend invitation", icon: "send", permission: manage, onSelect: () => resendInvite(a.id) },
    { label: "Change role", icon: "user-cog", permission: manage, disabled: self, onSelect: () => changeRole(a.id) },
    a.mfaEnabled && { label: "Reset MFA", icon: "key-round", permission: manage, disabled: self, onSelect: () => resetMfa(a.id) },
    a.status === "suspended"
      ? { label: "Restore access", icon: "circle-play", permission: manage, onSelect: () => setSuspended(a.id, false) }
      : { label: "Suspend", icon: "ban", danger: true, permission: manage, disabled: self, onSelect: () => setSuspended(a.id, true) },
  ].filter(Boolean);
}

export function adminsPage({ path }) {
  const tab = path.endsWith("/roles") ? "roles" : path.endsWith("/sessions") ? "sessions" : "admins";
  const admins = store.state.admins;
  const rows = admins.map((a) => ({ ...a, roleName: role(a.roleId).name }));
  const table = tab === "admins" ? dataTable({
    id: "admins",
    label: "Administrators",
    rows,
    defaultSort: { key: "active", dir: "desc" },
    search: { placeholder: "Search name or email", text: (r) => `${r.name} ${r.email}` },
    filters: [
      { key: "role", label: "Role", options: roleOptions(), value: (r) => r.roleId },
      { key: "status", label: "Status", options: statusOptions("admin"), value: (r) => r.status },
    ],
    rowHref: (r) => `#/admins/${r.id}`,
    rowName: (r) => r.name,
    columns: [
      { key: "name", label: "Administrator", hideable: false, sort: (r) => r.name, render: (r) => identity(r.name, r.email, { href: `#/admins/${r.id}` }) },
      { key: "role", label: "Role", sort: (r) => r.roleName, render: (r) => html`<a href="#/admins/roles/${r.roleId}">${r.roleName}</a>` },
      { key: "status", label: "Status", sort: (r) => r.status, render: (r) => statusBadge("admin", r.status) },
      { key: "mfa", label: "MFA", sort: (r) => String(r.mfaEnabled), render: (r) => (r.mfaEnabled ? badge("On", "success", "shield-check") : badge("Off", "warning", "shield-off")) },
      { key: "sessions", label: "Sessions", num: true, sort: (r) => sessionsOf(r.id).length, render: (r) => sessionsOf(r.id).length },
      { key: "active", label: "Last active", sort: (r) => r.lastActiveAt ?? "", render: (r) => html`<span class="nowrap">${relative(r.lastActiveAt)}</span>` },
    ],
    rowActions: adminMenu,
  }) : null;

  const roles = () => html`
    ${callout("neutral", "info", html`<span class="small">These are <strong>platform permissions</strong> for people who run the service. Businesses have their own CRM roles (Owner, Admin, Manager, Rep), which grant nothing here, and no platform role grants access to CRM records.</span>`)}
    ${panel({ title: "Roles", flush: true, body: html`<div class="table-wrap" tabindex="0" role="region" aria-label="Roles"><table class="table stack-table"><thead><tr><th scope="col">Role</th><th scope="col" class="col-num">Administrators</th><th scope="col" class="col-num">Permissions</th><th scope="col">Type</th></tr></thead><tbody>${store.state.roles.map((r) => html`<tr data-href="#/admins/roles/${r.id}"><td class="cell-primary"><a class="medium" href="#/admins/roles/${r.id}">${r.name}</a><div class="xsmall muted">${r.description}</div></td><td data-label="Administrators" class="col-num">${admins.filter((a) => a.roleId === r.id).length}</td><td data-label="Permissions" class="col-num">${r.permissions.length}</td><td data-label="Type">${r.locked ? badge("Locked", "neutral", "lock") : r.system ? badge("Built in", "plain") : badge("Custom", "info")}</td></tr>`)}</tbody></table></div>` })}
    ${panel({ title: "Permission matrix", description: "Which role can do what", flush: true, body: html`<div class="table-wrap" tabindex="0" role="region" aria-label="Permission matrix"><table class="table matrix"><thead><tr><th scope="col">Permission</th>${store.state.roles.map((r) => html`<th scope="col"><a href="#/admins/roles/${r.id}">${r.name.replace(" Admin", "")}</a></th>`)}</tr></thead><tbody>${PERMISSION_AREAS.map((area) => html`<tr class="matrix-section"><th scope="rowgroup" colspan="${store.state.roles.length + 1}">${area.area}</th></tr>${area.items.map(([key, label, sensitive]) => html`<tr><th scope="row">${label}${sensitive ? html` <span class="sensitive" title="Sensitive">${icon("shield-alert")}<span class="sr-only">Sensitive</span></span>` : ""}</th>${store.state.roles.map((r) => html`<td>${r.permissions.includes(key) ? html`<span class="tick">${icon("check")}<span class="sr-only">Allowed</span></span>` : html`<span class="muted" aria-label="Not allowed">—</span>`}</td>`)}</tr>`)}`)}</tbody></table></div>` })}`;

  const sessions = () => panel({ flush: true, body: store.state.adminSessions.length
    ? html`<div class="table-wrap" tabindex="0" role="region" aria-label="Active sessions"><table class="table stack-table"><thead><tr><th scope="col">Administrator</th><th scope="col">Device</th><th scope="col">Location</th><th scope="col">IP address</th><th scope="col">Started</th><th scope="col">Last seen</th><th scope="col" class="col-actions"><span class="sr-only">Actions</span></th></tr></thead><tbody>${store.state.adminSessions.map((s, i) => html`<tr><td class="cell-primary">${identity(admin(s.adminId).name, role(admin(s.adminId).roleId).name, { href: `#/admins/${s.adminId}`, size: "sm" })}</td><td data-label="Device">${s.browser} on ${s.device}</td><td data-label="Location">${s.location}</td><td data-label="IP address" class="mono">${s.ip}</td><td data-label="Started" class="nowrap">${relative(s.createdAt)}</td><td data-label="Last seen" class="nowrap">${relative(s.lastSeenAt)}</td><td class="col-actions">${i === 0 ? badge("Yours", "info") : button({ label: "Revoke", size: "sm", action: "revoke", arg: s.id, permission: "admins.manage" })}</td></tr>`)}</tbody></table></div>`
    : emptyState({ icon: "monitor-off", title: "No active sessions" }) });

  const noMfa = admins.filter((a) => !a.mfaEnabled && a.status === "active");

  return {
    title: "Administrators & Roles",
    crumbs: tab === "admins" ? [["Administrators & Roles"]] : [["Administrators & Roles", "#/admins"], [tab === "roles" ? "Roles" : "Sessions"]],
    html: html`${pageHeader({ title: "Administrators & Roles", description: "Who can run the platform, and what each of them may do.", actions: html`${tab === "roles" ? button({ label: "Create role", icon: "plus", href: "#/admins/roles/new", permission: "admins.manage" }) : ""}${button({ label: "Invite administrator", icon: "user-plus", variant: "primary", action: "invite", permission: "admins.manage" })}` })}
      ${metricStrip([
        { label: "Administrators", value: number(admins.filter((a) => a.status === "active").length), hint: "Active" },
        { label: "Super Admins", value: number(activeSupers().length), hint: activeSupers().length < 2 ? "Add a second one" : "" },
        { label: "Without MFA", value: number(noMfa.length), hint: noMfa.length ? noMfa.map((a) => a.name).join(", ") : "All enrolled" },
        { label: "Invitations open", value: number(admins.filter((a) => a.status === "invited").length) },
        { label: "Active sessions", value: number(store.state.adminSessions.length), href: "#/admins/sessions" },
      ], "Security status")}
      ${linkTabs([{ id: "admins", label: "Administrators", href: "#/admins", count: admins.length }, { id: "roles", label: "Roles", href: "#/admins/roles", count: store.state.roles.length }, { id: "sessions", label: "Active sessions", href: "#/admins/sessions", count: store.state.adminSessions.length }], tab, "Administration sections")}
      ${tab === "admins" ? table.html : tab === "roles" ? roles() : sessions()}`,
    mount: (root) => {
      table?.mount(root);
      root.querySelector("tbody tr[data-href]")?.closest("tbody").addEventListener("click", (event) => {
        const row = event.target.closest("tr[data-href]");
        if (tab === "roles" && row && !event.target.closest("a")) location.hash = row.dataset.href.slice(1);
      });
    },
    actions: { invite, revoke: revokeSession },
  };
}

export function adminDetailPage({ params }) {
  const a = admin(params.id);
  if (!a) return { title: "Administrator not found", crumbs: [["Administrators & Roles", "#/admins"], ["Not found"]], html: notFoundState("Administrator", "#/admins") };
  const r = role(a.roleId);
  const sessions = sessionsOf(a.id);
  const activity = store.state.audit.filter((e) => e.actorId === a.id).slice(0, 10);
  const self = a.id === CURRENT_ADMIN_ID;
  return {
    title: a.name,
    crumbs: [["Administrators & Roles", "#/admins"], [a.name]],
    html: html`${pageHeader({ leading: avatar(a.name, { size: "lg" }), title: a.name, badges: statusBadge("admin", a.status), description: a.email,
      actions: self ? button({ label: "My account", href: "#/account" }) : html`
        ${button({ label: "Change role", icon: "user-cog", action: "role", permission: "admins.manage" })}
        ${a.status === "suspended" ? button({ label: "Restore access", icon: "circle-play", variant: "primary", action: "restore", permission: "admins.manage" }) : button({ label: "Suspend", icon: "ban", variant: "danger-soft", action: "suspend", permission: "admins.manage" })}` })}
      ${self ? callout("neutral", "info", html`<span class="small">You cannot change your own role or status. Another Super Admin must do it.</span>`) : ""}
      <div class="grid cols-main align-start">
        <div class="stack">
          ${panel({ title: "Active sessions", flush: true, body: sessions.length ? html`<ul class="list">${sessions.map((s) => html`<li><span class="grow"><span class="medium">${s.browser} on ${s.device}</span><span class="xsmall muted block">${s.location} · ${s.ip} · ${relative(s.lastSeenAt)}</span></span>${self ? "" : button({ label: "Revoke", size: "sm", action: "revoke", arg: s.id, permission: "admins.manage" })}</li>`)}</ul>` : emptyState({ icon: "monitor-off", title: "Not signed in" }) })}
          ${panel({ title: "Recent activity", body: timeline(activity.map((e) => ({ icon: e.result === "success" ? "scroll-text" : "shield-x", tone: e.result === "success" ? "neutral" : "danger", title: sentence(e.action.replace(".", ": ")), meta: `${dateTime(e.at)} · ${e.resourceId}${e.result !== "success" ? ` · ${e.result}` : ""}` }))) })}
        </div>
        <div class="stack">
          ${panel({ title: "Profile", body: kv([["Role", html`<a href="#/admins/roles/${r.id}">${r.name}</a>`], ["Job title", a.title || "—"], ["Added", date(a.createdAt)], ["Last active", relative(a.lastActiveAt)]]) })}
          ${panel({ title: "Security status", body: kv([["MFA", a.mfaEnabled ? badge("On", "success", "shield-check") : badge("Not enrolled", "warning", "shield-off")], ["Status", statusBadge("admin", a.status)], ["Sessions", number(sessions.length)]]), footer: a.mfaEnabled && !self ? button({ label: "Reset MFA", size: "sm", variant: "danger-soft", action: "mfa", permission: "admins.manage" }) : null })}
          ${panel({ title: "Permissions", description: `${r.permissions.length} from the ${r.name} role`, body: html`<div class="chips">${PERMISSION_AREAS.filter((area) => area.items.some(([k]) => r.permissions.includes(k))).map((area) => html`<span class="chip">${area.area}</span>`)}</div>` })}
        </div>
      </div>`,
    actions: { role: () => changeRole(a.id), suspend: () => setSuspended(a.id, true), restore: () => setSuspended(a.id, false), mfa: () => resetMfa(a.id), revoke: revokeSession },
  };
}

export function roleEditorPage({ params }) {
  const isNew = params.roleId === "new";
  const existing = isNew ? null : role(params.roleId);
  if (!isNew && !existing) return { title: "Role not found", crumbs: [["Administrators & Roles", "#/admins"], ["Roles", "#/admins/roles"], ["Not found"]], html: notFoundState("Role", "#/admins/roles") };
  const r = existing ?? { name: "", description: "", permissions: [], locked: false, system: false };
  const readOnly = r.locked || !store.can("admins.manage");
  const holders = existing ? store.state.admins.filter((a) => a.roleId === existing.id) : [];
  const title = isNew ? "Create role" : existing.name;
  const off = readOnly ? "disabled" : "";

  return {
    title,
    crumbs: [["Administrators & Roles", "#/admins"], ["Roles", "#/admins/roles"], [title]],
    html: html`${pageHeader({ title, badges: r.locked ? badge("Locked", "neutral", "lock") : "", description: isNew ? "A custom platform role." : r.description,
      actions: existing && !existing.system ? button({ label: "Delete role", icon: "trash-2", variant: "danger-soft", action: "delete", permission: "admins.manage" }) : "" })}
      ${r.locked ? callout("neutral", "lock", html`<span class="small">Super Admin always has every permission and cannot be edited.</span>`) : ""}
      ${holders.length && !r.locked ? callout("info", "users", html`<span class="small">${holders.length} administrator${holders.length === 1 ? " has" : "s have"} this role; changes apply to them immediately.</span>`) : ""}
      <form class="stack form-page wide" novalidate>
        ${panel({ title: "Role", body: html`<div class="form-grid">${input({ name: "name", label: "Name", required: true, value: r.name, attrs: `maxlength="40" ${r.system || readOnly ? "readonly" : ""}` })}${input({ name: "description", label: "Description", required: true, value: r.description, attrs: `maxlength="120" ${off}` })}</div>` })}
        <fieldset data-multi="permissions" data-required-group>
          <legend class="sr-only">Platform permissions</legend>
          ${panel({ title: html`Platform permissions<span class="req" aria-hidden="true">*</span>`, description: "Shield marks a sensitive permission", flush: true, body: html`<div class="perm-grid">${PERMISSION_AREAS.map((area) => html`<div class="perm-area"><h3>${area.area}</h3>${area.items.map(([key, label, sensitive]) => checkbox({ name: "permissions", value: key, checked: r.permissions.includes(key), label: html`${label}${sensitive ? html` <span class="sensitive">${icon("shield-alert")}<span class="sr-only">Sensitive</span></span>` : ""}`, attrs: off }))}</div>`)}</div>`,
            footer: readOnly ? null : html`${button({ label: "Cancel", href: "#/admins/roles" })}<button type="submit" class="btn btn-primary">${isNew ? "Create role" : "Save role"}</button>` })}
        </fieldset>
      </form>`,
    mount: (root) => {
      const form = root.querySelector("form");
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        const values = validateForm(form, (v) => (store.state.roles.some((x) => x.id !== existing?.id && x.name.toLowerCase() === v.name.toLowerCase()) ? { name: "Another role already has this name." } : {}));
        if (!values) return;
        const id = existing?.id ?? newId("role");
        const save = () => store.update((state) => {
          if (existing) Object.assign(state.roles.find((x) => x.id === id), { description: values.description, name: values.name, permissions: values.permissions });
          else state.roles.push({ id, name: values.name, description: values.description, permissions: values.permissions, system: false, locked: false });
          store.audit({ action: existing ? "role.updated" : "role.created", resourceType: "role", resourceId: id, before: existing ? { permissions: existing.permissions.length } : null, after: { permissions: values.permissions.length } });
        });
        const added = values.permissions.filter((p) => !r.permissions.includes(p));
        const removed = r.permissions.filter((p) => !values.permissions.includes(p));
        confirmAction({
          title: existing ? `Save changes to ${existing.name}?` : `Create ${values.name}?`,
          confirmLabel: existing ? "Save role" : "Create role",
          tone: "warning",
          impact: [`${added.length} permissions added, ${removed.length} removed.`, `${holders.length} administrators affected.`],
          onConfirm: () => {
            save();
            toast(existing ? "Role saved" : "Role created");
            location.hash = "#/admins/roles";
          },
        });
      });
    },
    actions: {
      delete: () => {
        if (holders.length) {
          toast("This role is in use", { tone: "danger", detail: `Move ${holders.length} administrators to another role first.` });
          return;
        }
        confirmAction({
          title: `Delete ${existing.name}?`, danger: true, confirmLabel: "Delete role", impact: ["The role is removed. No administrator holds it."],
          onConfirm: () => {
            location.hash = "#/admins/roles";
            store.update((state) => {
              state.roles = state.roles.filter((x) => x.id !== existing.id);
              store.audit({ action: "role.deleted", resourceType: "role", resourceId: existing.id });
            });
            toast("Role deleted");
          },
        });
      },
    },
  };
}

