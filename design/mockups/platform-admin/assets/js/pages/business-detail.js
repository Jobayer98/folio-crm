/** One business: what it pays for, who is in it and what happened to it. No CRM record content. */
import { dataTable } from "../components/table.js";
import { avatar, badge, button, callout, emptyState, identity, kv, linkTabs, notFoundState, pageHeader, panel, progress, statusBadge, timeline, icon } from "../components/ui.js";
import { openMenu } from "../components/overlays.js";
import { ADDONS } from "../data/catalog.js";
import { auditFor, business, connectionsOf, entitlementsFor, invoicesOf, membershipsOf, memberCount, mrrOf, moduleByKey, ownerOf, plan, planLabel, provider, subscriptionOf, usageRows, user, versionOf, workspace, workspacesOf, admin } from "../selectors.js";
import { store } from "../store.js";
import { date, dateTime, money, number, relative, sentence } from "../utils/format.js";
import { html } from "../utils/html.js";
import { reactivateBusiness, requestSupportAccess, suspendBusiness } from "./shared/business-actions.js";
import { subscriptionActions } from "./shared/subscription-actions.js";

const TABS = [["overview", "Overview"], ["workspaces", "Workspaces"], ["members", "Members"], ["subscription", "Subscription"], ["usage", "Usage & Limits"], ["integrations", "Integrations"], ["activity", "Activity & Audit"]];

export function businessDetailPage({ params }) {
  const b = business(params.id);
  if (!b) return { title: "Business not found", crumbs: [["Businesses", "#/businesses"], ["Not found"]], html: notFoundState("Business", "#/businesses") };
  const tab = TABS.some(([id]) => id === params.tab) ? params.tab : "overview";
  const sub = subscriptionOf(b.id);
  const owner = ownerOf(b.id);
  const tabLabel = TABS.find(([id]) => id === tab)[1];
  const content = { overview, workspaces: workspacesTab, members: membersTab, subscription: subscriptionTab, usage: usageTab, integrations: integrationsTab, activity: activityTab }[tab](b, sub);

  const header = pageHeader({
    leading: avatar(b.name, { square: true, size: "lg" }),
    title: b.name,
    badges: html`${statusBadge("business", b.status)}`,
    meta: html`<span>${icon("repeat")}${planLabel(sub)} ${statusBadge("subscription", sub.status)}</span><a href="#/users/${owner.id}">${icon("user")}${owner.name}</a><span>${icon("map-pin")}${b.city}, ${b.country}</span><span class="mono">${b.id}</span>`,
    actions: html`
      ${button({ label: "Manage subscription", icon: "repeat", action: "subscription", permission: "subscriptions.manage", attrs: 'aria-haspopup="menu" aria-expanded="false"' })}
      ${button({ label: "Request support access", icon: "key-round", action: "access", permission: "support.access" })}
      ${button({ icon: "ellipsis", action: "more", ariaLabel: "More actions", tip: "More actions", attrs: 'aria-haspopup="menu" aria-expanded="false"' })}`,
  });

  return {
    title: `${b.name} · ${tabLabel}`,
    crumbs: [["Businesses", "#/businesses"], [b.name, `#/businesses/${b.id}`], ...(tab === "overview" ? [] : [[tabLabel]])],
    html: html`${header}
      ${b.status === "suspended" ? callout("danger", "ban", html`<strong>Suspended ${date(b.suspension.at)}: ${b.suspension.reason}.</strong> <span class="secondary">${b.suspension.note} By ${admin(b.suspension.by)?.name ?? "an administrator"}.</span>`, button({ label: "Reactivate", size: "sm", action: "reactivate", permission: "businesses.suspend" })) : ""}
      ${linkTabs(TABS.map(([id, label]) => ({ id, label, href: `#/businesses/${b.id}${id === "overview" ? "" : `/${id}`}`, count: id === "workspaces" ? workspacesOf(b.id).length : id === "members" ? memberCount(b.id) : undefined })), tab, "Business sections")}
      ${content.html}`,
    mount: content.mount,
    actions: {
      access: () => requestSupportAccess(b.id),
      reactivate: () => reactivateBusiness(b.id),
      subscription: (_arg, node) => openMenu(node, subscriptionActions(sub), { label: "Manage subscription" }),
      "plan-menu": (_arg, node) => openMenu(node, subscriptionActions(sub), { label: "Manage subscription" }),
      more: (_arg, node) => openMenu(node, [
        { label: "Review activity", icon: "history", href: `#/businesses/${b.id}/activity` },
        { label: "View subscription", icon: "repeat", href: `#/subscriptions/${sub.id}`, permission: "subscriptions.view" },
        "separator",
        b.status === "suspended"
          ? { label: "Reactivate business", icon: "circle-play", permission: "businesses.suspend", onSelect: () => reactivateBusiness(b.id) }
          : { label: "Suspend business", icon: "ban", danger: true, permission: "businesses.suspend", onSelect: () => suspendBusiness(b.id) },
      ]),
    },
  };
}

const usagePanel = (b, rows, title = "Usage", link = true) => panel({
  title,
  actions: link ? html`<a class="small" href="#/businesses/${b.id}/usage">All limits</a>` : "",
  body: html`<div class="stack">${rows.map((r) => progress({ label: r.label, used: r.used, limit: r.limit }))}</div>`,
});

const history = (b, sub) => [
  ...sub.events.map((e) => ({ at: e.at, title: e.type, detail: e.detail, icon: "repeat", tone: /fail|past due/i.test(e.type) ? "warning" : /cancel|expired/i.test(e.type) ? "neutral" : "info" })),
  ...auditFor(b.id).filter((e) => e.action.startsWith("business.")).map((e) => ({ at: e.at, title: sentence(e.action.replace("business.", "Business ")), detail: e.reason ?? `by ${e.actorName}`, icon: "building-2", tone: e.action.endsWith("suspended") ? "danger" : "success" })),
].sort((a, z) => z.at.localeCompare(a.at));

function overview(b, sub) {
  const owner = ownerOf(b.id);
  const rows = usageRows(b.id).filter((r) => r.limit !== 0).slice(0, 4);
  return {
    html: html`<div class="grid cols-main align-start">
      <div class="stack">
        ${panel({ title: "Business information", body: kv([
          ["Legal name", b.name], ["Industry", b.industry], ["Location", `${b.city}, ${b.country}`], ["Time zone", b.timezone], ["Domain", b.domain],
          ["Owner", html`<a href="#/users/${owner.id}">${owner.name}</a> <span class="muted">${owner.email}</span>`], ["Registered", dateTime(b.registeredAt)], ["Last activity", relative(b.lastActivityAt)],
          ["Business ID", html`<span class="mono">${b.id}</span>`],
        ]) })}
        ${panel({ title: "Account history", body: timeline(history(b, sub).slice(0, 8).map((e) => ({ icon: e.icon, tone: e.tone, title: e.title, meta: `${dateTime(e.at)} · ${e.detail}` }))) })}
      </div>
      <div class="stack">
        ${panel({ title: "Subscription", actions: statusBadge("subscription", sub.status), body: kv([
          ["Plan", html`<a href="#/plans/${sub.planId}">${planLabel(sub)}</a>`], ["Billing", sentence(sub.interval)], ["MRR", money(mrrOf(sub), { cents: true })],
          [sub.status === "trialing" ? "Trial ends" : sub.cancelAtPeriodEnd ? "Ends" : "Renews", ["canceled", "expired", "paused"].includes(sub.status) ? "—" : date(sub.currentPeriodEnd)],
        ]), footer: html`<a class="small" href="#/businesses/${b.id}/subscription">Subscription details</a>` })}
        ${usagePanel(b, rows)}
      </div>
    </div>`,
  };
}

function workspacesTab(b) {
  const rows = workspacesOf(b.id);
  return {
    html: html`${callout("neutral", "lock", html`<span class="small">Platform administrators see record counts only. Leads, deals, contacts and conversations stay inside the workspace.</span>`)}
      ${panel({ flush: true, body: html`<div class="table-wrap" tabindex="0" role="region" aria-label="Workspaces"><table class="table stack-table"><thead><tr><th scope="col">Workspace</th><th scope="col" class="col-num">Members</th><th scope="col">Currency</th><th scope="col">Time zone</th><th scope="col" class="col-num">Contacts</th><th scope="col" class="col-num">Leads</th><th scope="col" class="col-num">Deals</th><th scope="col">Created</th></tr></thead><tbody>${rows.map((w) => html`<tr><td class="cell-primary max-md">${identity(w.name, w.id, { square: true })}</td><td data-label="Members" class="col-num">${membershipsOf(b.id).filter((m) => m.workspaceId === w.id && m.status === "active").length}</td><td data-label="Currency">${w.currency}</td><td data-label="Time zone">${w.timezone}</td><td data-label="Contacts" class="col-num">${number(w.records.contacts)}</td><td data-label="Leads" class="col-num">${number(w.records.leads)}</td><td data-label="Deals" class="col-num">${number(w.records.deals)}</td><td data-label="Created" class="nowrap">${date(w.createdAt)}</td></tr>`)}</tbody></table></div>` })}`,
  };
}

function membersTab(b) {
  const rows = membershipsOf(b.id).map((m) => ({ ...m, user: user(m.userId), space: workspace(m.workspaceId) }));
  const table = dataTable({
    id: `members-${b.id}`,
    label: `Members of ${b.name}`,
    rows,
    exportName: `${b.id}-members`,
    defaultSort: { key: "role", dir: "asc" },
    search: { placeholder: "Search name or email", text: (r) => `${r.user.name} ${r.user.email}` },
    filters: [
      { key: "workspace", label: "Workspace", options: workspacesOf(b.id).map((w) => [w.id, w.name]), value: (r) => r.workspaceId },
      { key: "role", label: "CRM role", options: ["Owner", "Admin", "Manager", "Rep"].map((r) => [r, r]), value: (r) => r.role },
    ],
    rowHref: (r) => `#/users/${r.userId}`,
    rowName: (r) => r.user.name,
    columns: [
      { key: "name", label: "Member", hideable: false, className: "max-md", sort: (r) => r.user.name, csv: (r) => r.user.name, render: (r) => identity(r.user.name, r.user.email, { href: `#/users/${r.userId}` }) },
      { key: "workspace", label: "Workspace", sort: (r) => r.space.name, csv: (r) => r.space.name, render: (r) => r.space.name },
      { key: "role", label: "CRM role", sort: (r) => ["Owner", "Admin", "Manager", "Rep"].indexOf(r.role), csv: (r) => r.role, render: (r) => badge(r.role, "plain") },
      { key: "membership", label: "Membership", sort: (r) => r.status, csv: (r) => r.status, render: (r) => statusBadge("membership", r.status) },
      { key: "account", label: "User status", sort: (r) => r.user.status, csv: (r) => r.user.status, render: (r) => statusBadge("user", r.user.status) },
      { key: "active", label: "Last active", sort: (r) => r.user.lastActiveAt ?? "", csv: (r) => r.user.lastActiveAt ?? "", render: (r) => relative(r.user.lastActiveAt) },
    ],
  });
  return { html: table.html, mount: table.mount };
}

function subscriptionTab(b, sub) {
  const invoices = invoicesOf(b.id).slice().reverse().slice(0, 6);
  const addons = sub.addons.map((id) => ADDONS.find((a) => a.id === id).name);
  return {
    html: html`<div class="grid cols-main align-start">
      <div class="stack">
        ${panel({ title: "Subscription", actions: html`${statusBadge("subscription", sub.status)}${button({ label: "Manage", size: "sm", icon: "chevron-down", action: "plan-menu", permission: "subscriptions.manage", attrs: 'aria-haspopup="menu" aria-expanded="false"' })}`, body: kv([
          ["Plan version", html`<a href="#/plans/${sub.planId}">${planLabel(sub)}</a>`], ["Billing interval", sentence(sub.interval)], ["Current period", `${date(sub.currentPeriodStart)} to ${date(sub.currentPeriodEnd)}`],
          ["Trial ends", date(sub.trialEndsAt)], ["Add-ons", addons.join(", ") || "None"], ["Coupon", sub.couponCode ?? "None"], ["MRR", money(mrrOf(sub), { cents: true })],
        ]), footer: html`<a class="small" href="#/subscriptions/${sub.id}">Timeline and renewal</a>` })}
        ${panel({ title: "Recent invoices", flush: true, body: invoices.length ? html`<ul class="list">${invoices.map((i) => html`<li><a class="row-link" href="#/billing/invoices/${i.id}"><span class="grow"><span class="medium">${i.number}</span><span class="xsmall muted block">${date(i.issuedAt)}</span></span><span class="num">${money(i.amount, { cents: true })}</span>${statusBadge("invoice", i.status)}</a></li>`)}</ul>` : emptyState({ icon: "receipt", title: "No invoices yet", text: "Invoices start when a subscription becomes paid." }) })}
      </div>
      ${panel({ title: "Included modules", body: html`<div class="chips">${versionOf(sub.planId, sub.planVersion).modules.map((m) => html`<a class="chip" href="#/modules/${m}">${icon(moduleByKey(m).icon)}${moduleByKey(m).name}</a>`)}</div><p class="small muted mt-3">A module in the plan is an entitlement. What each person may do with it still depends on their CRM role.</p>` })}
    </div>`,
  };
}

function usageTab(b, sub) {
  const rows = usageRows(b.id);
  const features = entitlementsFor(sub);
  return {
    html: html`<div class="grid cols-2 align-start">
      ${usagePanel(b, rows, "Usage against limits", false)}
      ${panel({ title: "Features on this subscription", description: `From ${plan(sub.planId).name} v${sub.planVersion} and add-ons`, flush: true, body: html`<ul class="list compact">${[["custom_fields", "Custom fields"], ["duplicate_detection", "Duplicate detection"], ["advanced_reports", "Advanced reports"], ["data_export", "Data export"], ["api_access", "API access"], ["sso", "Single sign-on"], ["priority_support", "Priority support"]].map(([key, label]) => html`<li><span class="grow">${label}</span>${features[key] ? badge("Included", "success", "check") : badge("Not included", "neutral", "minus")}</li>`)}<li><span class="grow">Audit history</span><span class="num">${number(features.audit_retention_days)} days</span></li></ul>` })}
    </div>`,
  };
}

function integrationsTab(b) {
  const rows = connectionsOf(b.id);
  return {
    html: html`${callout("neutral", "plug", html`<span class="small">These are <strong>customer connections</strong>: authorizations this business made in its own workspaces. Platform credentials for each provider live under <a href="#/integrations">Integration Providers</a>.</span>`)}
      ${panel({ flush: true, body: rows.length ? html`<div class="table-wrap" tabindex="0" role="region" aria-label="Connections"><table class="table stack-table"><thead><tr><th scope="col">Provider</th><th scope="col">Workspace</th><th scope="col">Connected by</th><th scope="col">Status</th><th scope="col">Last sync</th></tr></thead><tbody>${rows.map((c) => html`<tr><td class="cell-primary">${identity(provider(c.providerId).name, provider(c.providerId).category, { href: `#/integrations/${c.providerId}`, square: true })}</td><td data-label="Workspace">${workspace(c.workspaceId).name}</td><td data-label="Connected by"><a href="#/users/${c.connectedByUserId}">${user(c.connectedByUserId).name}</a></td><td data-label="Status">${statusBadge("connection", c.status)}</td><td data-label="Last sync" class="nowrap">${relative(c.lastSyncAt)}</td></tr>`)}</tbody></table></div>` : emptyState({ icon: "plug", title: "No connections", text: "This business has not connected any provider." }) })}`,
  };
}

function activityTab(b) {
  const rows = auditFor(b.id);
  const requests = store.state.accessRequests.filter((r) => r.businessId === b.id);
  return {
    html: html`<div class="grid cols-main align-start">
      ${panel({ title: "Audit entries for this business", actions: store.can("audit.view") ? html`<a class="small" href="#/audit?business=${b.id}">Open in audit log</a>` : "", body: timeline(rows.slice(0, 20).map((e) => ({ icon: e.result === "success" ? "check" : "x", tone: e.result === "success" ? "neutral" : "danger", title: sentence(e.action.replace(".", ": ")), meta: `${dateTime(e.at)} · ${e.actorName}${e.reason ? ` · ${e.reason}` : ""}` }))) })}
      ${panel({ title: "Support access", flush: true, body: requests.length ? html`<ul class="list">${requests.map((r) => html`<li><a class="row-link" href="#/support/access/${r.id}"><span class="grow"><span class="medium">${r.id}</span><span class="xsmall muted block">${r.requestedBy} · ${relative(r.requestedAt)}</span></span>${statusBadge("access", r.status)}</a></li>`)}</ul>` : emptyState({ icon: "key-round", title: "Never requested" }) })}
    </div>`,
  };
}
