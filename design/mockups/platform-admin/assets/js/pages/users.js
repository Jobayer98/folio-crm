/** Global user directory. A user exists once and may belong to several businesses and workspaces. */
import { confirmAction, openMenu, perform, toast } from "../components/overlays.js";
import { dataTable } from "../components/table.js";
import { avatar, badge, button, callout, emptyState, icon, identity, kv, linkTabs, metricStrip, notFoundState, pageHeader, panel, statusBadge, statusOptions, timeline } from "../components/ui.js";
import { businessesOfUser, membershipsOfUser, plan, subscriptionOf, user, workspace } from "../selectors.js";
import { store } from "../store.js";
import { date, dateTime, number, nowIso, plural, relative, sentence } from "../utils/format.js";
import { html } from "../utils/html.js";

const yesNo = (ok, yes, no) => (ok ? badge(yes, "success", "check") : badge(no, "warning", "minus"));
const sessionsOf = (userId) => store.state.sessions.filter((s) => s.userId === userId);

function securityEvent(state, userId, type, detail, tone = "neutral") {
  state.securityEvents.push({ id: `sev_${Date.now().toString(36)}`, userId, at: nowIso(), type, detail, ip: "—", tone });
}

function disableUser(id) {
  const u = user(id);
  confirmAction({
    title: `Disable ${u.name}?`,
    danger: true,
    confirmLabel: "Disable user",
    impact: [`Sign-in is blocked for every business they belong to (${businessesOfUser(id).length}).`, `${plural(sessionsOf(id).length, "active session")} end now.`, "Memberships and the records they own are kept."],
    reason: { placeholder: "Who asked, and why" },
    onConfirm: ({ note }) => {
      store.update((state) => {
        const record = state.users.find((x) => x.id === id);
        const before = record.status;
        record.status = "disabled";
        record.lockedReason = note;
        state.sessions = state.sessions.filter((s) => s.userId !== id);
        securityEvent(state, id, "Account disabled", note, "danger");
        store.audit({ action: "user.disabled", resourceType: "user", resourceId: id, reason: note, before: { status: before }, after: { status: "disabled" } });
      });
      toast(`${u.name} disabled`);
    },
  });
}

function setStatus(id, action, success, type) {
  perform(() => store.update((state) => {
    const record = state.users.find((x) => x.id === id);
    const before = record.status;
    record.status = "active";
    record.lockedReason = null;
    securityEvent(state, id, type, `By ${store.admin().name}`, "success");
    store.audit({ action, resourceType: "user", resourceId: id, before: { status: before }, after: { status: "active" } });
  }), success);
}

function revokeSessions(userId, sessionId) {
  const u = user(userId);
  const count = sessionId ? 1 : sessionsOf(userId).length;
  confirmAction({
    title: sessionId ? "Revoke this session?" : "Revoke all sessions?",
    confirmLabel: "Revoke",
    danger: true,
    impact: [`${u.name} is signed out of ${plural(count, "session")} within a minute.`, "Their password and MFA are unchanged; they can sign in again."],
    onConfirm: () => {
      store.update((state) => {
        state.sessions = state.sessions.filter((s) => (sessionId ? s.id !== sessionId : s.userId !== userId));
        securityEvent(state, userId, "Sessions revoked", `${count} ended by ${store.admin().name}`, "warning");
        store.audit({ action: "user.sessions_revoked", resourceType: "user", resourceId: userId, metadata: { count } });
      });
      toast(`${plural(count, "session")} revoked`);
    },
  });
}

const resend = (id) => perform(() => store.update(() => store.audit({ action: "user.verification_resent", resourceType: "user", resourceId: id })), "Verification email sent", "Simulated: no email leaves this prototype.");

function userActions(u) {
  return [
    u.status === "locked" && { label: "Unlock", icon: "lock-open", permission: "users.manage", onSelect: () => setStatus(u.id, "user.unlocked", "Account unlocked", "Account unlocked") },
    u.status === "disabled" && { label: "Enable", icon: "circle-play", permission: "users.manage", onSelect: () => setStatus(u.id, "user.enabled", "Account enabled", "Account enabled") },
    !u.emailVerified && { label: "Resend verification", icon: "send", permission: "users.manage", onSelect: () => resend(u.id) },
    { label: "Revoke sessions", icon: "monitor-x", permission: "users.manage", disabled: !sessionsOf(u.id).length, onSelect: () => revokeSessions(u.id) },
    u.status !== "disabled" && { label: "Disable user", icon: "ban", danger: true, permission: "users.manage", onSelect: () => disableUser(u.id) },
  ].filter(Boolean);
}

export function usersPage() {
  const s = store.state;
  const rows = s.users.map((u) => ({ ...u, businesses: businessesOfUser(u.id), memberships: membershipsOfUser(u.id).length }));
  const table = dataTable({
    id: "users",
    label: "Users",
    rows,
    pageSize: 25,
    exportName: "users",
    defaultSort: { key: "active", dir: "desc" },
    search: { placeholder: "Search name, email or business", text: (r) => `${r.name} ${r.email} ${r.id} ${r.businesses.map((b) => b.name).join(" ")}` },
    filters: [
      { key: "status", label: "Status", options: statusOptions("user"), value: (r) => r.status },
      { key: "verified", label: "Email", options: [["true", "Verified"], ["false", "Not verified"]], value: (r) => r.emailVerified },
      { key: "mfa", label: "MFA", options: [["true", "On"], ["false", "Off"]], value: (r) => r.mfaEnabled },
      { key: "multi", label: "Membership", options: [["one", "One business"], ["many", "Several businesses"]], value: (r) => (r.businesses.length > 1 ? "many" : "one") },
    ],
    dateFilter: { label: "Registered", value: (r) => r.registeredAt },
    rowHref: (r) => `#/users/${r.id}`,
    rowName: (r) => r.name,
    columns: [
      { key: "name", label: "User", hideable: false, className: "max-md", sort: (r) => r.name, csv: (r) => r.name, render: (r) => identity(r.name, r.email, { href: `#/users/${r.id}` }) },
      { key: "email", label: "Email address", hidden: true, sort: (r) => r.email, csv: (r) => r.email, render: (r) => r.email },
      { key: "businesses", label: "Business memberships", className: "max-md", sort: (r) => r.businesses.length, csv: (r) => r.businesses.map((b) => b.name).join("; "), render: (r) => html`<span class="truncate" title="${r.businesses.map((b) => b.name).join(", ")}">${r.businesses[0]?.name}${r.businesses.length > 1 ? html` <span class="chip">+${r.businesses.length - 1}</span>` : ""}</span>` },
      { key: "verified", label: "Email verified", sort: (r) => String(r.emailVerified), csv: (r) => (r.emailVerified ? "yes" : "no"), render: (r) => yesNo(r.emailVerified, "Verified", "Unverified") },
      { key: "mfa", label: "MFA", sort: (r) => String(r.mfaEnabled), csv: (r) => (r.mfaEnabled ? "on" : "off"), render: (r) => (r.mfaEnabled ? badge("On", "success", "shield-check") : badge("Off", "neutral", "shield-off")) },
      { key: "status", label: "Status", sort: (r) => r.status, csv: (r) => r.status, render: (r) => statusBadge("user", r.status) },
      { key: "active", label: "Last active", sort: (r) => r.lastActiveAt ?? "", csv: (r) => r.lastActiveAt ?? "", render: (r) => html`<span class="nowrap">${relative(r.lastActiveAt)}</span>` },
      { key: "registered", label: "Registered", sort: (r) => r.registeredAt, csv: (r) => r.registeredAt.slice(0, 10), render: (r) => html`<span class="nowrap">${date(r.registeredAt)}</span>` },
    ],
    rowActions: (r) => [{ label: "View profile", icon: "arrow-right", href: `#/users/${r.id}` }, ...userActions(r)],
  });

  return {
    title: "Users",
    crumbs: [["Users"]],
    html: html`${pageHeader({ title: "Users", description: "Every sign-in identity on the platform. One person, one user, however many businesses they work in." })}
      ${metricStrip([
        { label: "All users", value: number(rows.length), hint: `${number(s.memberships.length)} memberships` },
        { label: "Active in 30 days", value: number(rows.filter((r) => r.lastActiveAt && Date.parse(r.lastActiveAt) > Date.parse(nowIso()) - 30 * 86_400_000).length) },
        { label: "MFA on", value: `${Math.round((rows.filter((r) => r.mfaEnabled).length / rows.length) * 100)}%`, hint: `${rows.filter((r) => r.mfaEnabled).length} users` },
        { label: "Locked", value: number(rows.filter((r) => r.status === "locked").length), hint: "Need unlocking" },
        { label: "Unverified email", value: number(rows.filter((r) => !r.emailVerified).length) },
      ])}
      ${table.html}`,
    mount: table.mount,
  };
}

const TABS = [["profile", "Profile"], ["memberships", "Business Memberships"], ["sessions", "Active Sessions"], ["security", "Security Events"], ["audit", "Audit History"]];

export function userDetailPage({ params }) {
  const u = user(params.id);
  if (!u) return { title: "User not found", crumbs: [["Users", "#/users"], ["Not found"]], html: notFoundState("User", "#/users") };
  const tab = TABS.some(([id]) => id === params.tab) ? params.tab : "profile";
  const tabLabel = TABS.find(([id]) => id === tab)[1];
  const memberships = membershipsOfUser(u.id);
  const businesses = businessesOfUser(u.id);
  const sessions = sessionsOf(u.id);
  const events = store.state.securityEvents.filter((e) => e.userId === u.id).sort((a, b) => b.at.localeCompare(a.at));
  const audit = store.state.audit.filter((e) => e.resourceType === "user" && e.resourceId === u.id);

  const content = {
    profile: () => panel({ title: "Profile", body: kv([
      ["Name", u.name], ["Email", u.email], ["Email verification", yesNo(u.emailVerified, "Verified", "Unverified")], ["Multi-factor authentication", u.mfaEnabled ? "On (authenticator app)" : "Off"],
      ["User status", statusBadge("user", u.status)], ["Registered", dateTime(u.registeredAt)], ["Last active", relative(u.lastActiveAt)], ["User ID", html`<span class="mono">${u.id}</span>`],
    ]) }),
    memberships: () => html`${callout("neutral", "info", html`<span class="small">A membership joins this user to one workspace with one CRM role. CRM roles are separate from platform administrator roles.</span>`)}
      ${businesses.map((b) => panel({
        title: html`<a href="#/businesses/${b.id}">${b.name}</a>`,
        description: `${plan(subscriptionOf(b.id).planId).name} plan${b.ownerUserId === u.id ? " · business owner" : ""}`,
        actions: statusBadge("business", b.status),
        flush: true,
        body: html`<ul class="list">${memberships.filter((m) => m.businessId === b.id).map((m) => html`<li><span class="grow"><span class="medium">${workspace(m.workspaceId).name}</span><span class="xsmall muted block">Joined ${date(m.joinedAt)}</span></span>${badge(m.role, "plain")}${statusBadge("membership", m.status)}</li>`)}</ul>`,
      }))}`,
    sessions: () => panel({ title: "Active sessions", actions: sessions.length ? button({ label: "Revoke all", size: "sm", variant: "danger-soft", action: "revoke-all", permission: "users.manage" }) : "", flush: true, body: sessions.length
      ? html`<div class="table-wrap" tabindex="0" role="region" aria-label="Sessions"><table class="table stack-table"><thead><tr><th scope="col">Device</th><th scope="col">IP address</th><th scope="col">Started</th><th scope="col">Last seen</th><th scope="col" class="col-actions"><span class="sr-only">Actions</span></th></tr></thead><tbody>${sessions.map((s) => html`<tr><td class="cell-primary"><span class="row">${icon(/phone|iPad/i.test(s.device) ? "smartphone" : "monitor", "muted")}<span>${s.browser} on ${s.device}</span></span></td><td data-label="IP address" class="mono">${s.ip}</td><td data-label="Started" class="nowrap">${dateTime(s.createdAt)}</td><td data-label="Last seen" class="nowrap">${relative(s.lastSeenAt)}</td><td class="col-actions">${button({ label: "Revoke", size: "sm", action: "revoke", arg: s.id, permission: "users.manage" })}</td></tr>`)}</tbody></table></div>`
      : emptyState({ icon: "monitor-off", title: "No active sessions", text: "This user is signed out everywhere." }) }),
    security: () => panel({ title: "Security events", body: timeline(events.map((e) => ({ icon: e.tone === "danger" ? "shield-alert" : e.tone === "success" ? "shield-check" : "shield", tone: e.tone, title: e.type, meta: `${dateTime(e.at)} · ${e.detail}${e.ip !== "—" ? ` · ${e.ip}` : ""}` }))) }),
    audit: () => panel({ title: "Administrator actions on this user", body: timeline(audit.map((e) => ({ icon: "scroll-text", title: sentence(e.action.replace(".", ": ")), meta: `${dateTime(e.at)} · ${e.actorName}${e.reason ? ` · ${e.reason}` : ""}` }))) }),
  }[tab];

  const primary = u.status === "locked" ? { label: "Unlock", icon: "lock-open", action: "unlock", variant: "primary" } : u.status === "disabled" ? { label: "Enable", icon: "circle-play", action: "enable" } : { label: "Disable user", icon: "ban", action: "disable", variant: "danger-soft" };

  return {
    title: `${u.name} · ${tabLabel}`,
    crumbs: [["Users", "#/users"], [u.name, `#/users/${u.id}`], ...(tab === "profile" ? [] : [[tabLabel]])],
    html: html`${pageHeader({
      leading: avatar(u.name, { size: "lg" }),
      title: u.name,
      badges: statusBadge("user", u.status),
      meta: html`<span>${icon("mail")}${u.email}</span><span>${icon("building-2")}${plural(businesses.length, "business", "businesses")}, ${plural(memberships.length, "workspace")}</span>`,
      actions: html`${button({ ...primary, permission: "users.manage" })}${button({ icon: "ellipsis", action: "more", ariaLabel: "More actions", tip: "More actions", attrs: 'aria-haspopup="menu" aria-expanded="false"' })}`,
    })}
      ${u.lockedReason ? callout(u.status === "locked" ? "warning" : "neutral", u.status === "locked" ? "lock" : "ban", html`<strong>${u.status === "locked" ? "Locked" : "Disabled"}:</strong> ${u.lockedReason}`) : ""}
      ${linkTabs(TABS.map(([id, label]) => ({ id, label, href: `#/users/${u.id}${id === "profile" ? "" : `/${id}`}`, count: id === "memberships" ? memberships.length : id === "sessions" ? sessions.length : undefined })), tab, "User sections")}
      ${content()}`,
    actions: {
      disable: () => disableUser(u.id),
      enable: () => setStatus(u.id, "user.enabled", "Account enabled", "Account enabled"),
      unlock: () => setStatus(u.id, "user.unlocked", "Account unlocked", "Account unlocked"),
      "revoke-all": () => revokeSessions(u.id),
      revoke: (id) => revokeSessions(u.id, id),
      more: (_arg, node) => openMenu(node, userActions(u)),
    },
  };
}

