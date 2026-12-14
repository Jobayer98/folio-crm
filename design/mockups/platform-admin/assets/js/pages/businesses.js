/** Business directory. */
import { dataTable, presetFilters } from "../components/table.js";
import { identity, metricStrip, pageHeader, statusBadge, statusOptions } from "../components/ui.js";
import { memberCount, ownerOf, plan, subscriptionOf, trialsEnding, workspacesOf } from "../selectors.js";
import { store } from "../store.js";
import { date, number, relative } from "../utils/format.js";
import { html } from "../utils/html.js";
import { reactivateBusiness, requestSupportAccess, suspendBusiness } from "./shared/business-actions.js";
import { changePlan } from "./shared/subscription-actions.js";

export function businessesPage({ query }) {
  const s = store.state;
  const rows = s.businesses.map((b) => {
    const sub = subscriptionOf(b.id);
    return { ...b, owner: ownerOf(b.id), sub, plan: plan(sub.planId).name, workspaces: workspacesOf(b.id).length, members: memberCount(b.id) };
  });
  const count = (fn) => rows.filter(fn).length;

  const config = {
    id: "businesses",
    label: "Businesses",
    rows,
    defaultSort: { key: "registered", dir: "desc" },
    exportName: "businesses",
    search: { placeholder: "Search name, owner or domain", text: (r) => `${r.name} ${r.owner.name} ${r.owner.email} ${r.domain} ${r.id}` },
    filters: [
      { key: "plan", label: "Plan", options: s.plans.filter((p) => rows.some((r) => r.sub.planId === p.id)).map((p) => [p.id, p.name]), value: (r) => r.sub.planId },
      { key: "business", label: "Business status", options: statusOptions("business"), value: (r) => r.status },
      { key: "status", label: "Subscription", options: statusOptions("subscription"), value: (r) => r.sub.status },
    ],
    dateFilter: { label: "Registered", value: (r) => r.registeredAt },
    rowHref: (r) => `#/businesses/${r.id}`,
    rowName: (r) => r.name,
    columns: [
      { key: "name", label: "Business", hideable: false, className: "max-md", sort: (r) => r.name, csv: (r) => r.name, render: (r) => identity(r.name, r.domain, { href: `#/businesses/${r.id}`, square: true }) },
      { key: "owner", label: "Owner", className: "max-sm", sort: (r) => r.owner.name, csv: (r) => `${r.owner.name} <${r.owner.email}>`, render: (r) => html`<span class="truncate" title="${r.owner.email}">${r.owner.name}</span>` },
      { key: "plan", label: "Plan", sort: (r) => r.plan, csv: (r) => r.plan, render: (r) => html`<span class="nowrap">${r.plan}</span>` },
      { key: "workspaces", label: "Workspaces", num: true, sort: (r) => r.workspaces, csv: (r) => r.workspaces, render: (r) => number(r.workspaces) },
      { key: "members", label: "Members", num: true, sort: (r) => r.members, csv: (r) => r.members, render: (r) => number(r.members) },
      { key: "business", label: "Business status", sort: (r) => r.status, csv: (r) => r.status, render: (r) => statusBadge("business", r.status) },
      { key: "status", label: "Subscription", sort: (r) => r.sub.status, csv: (r) => r.sub.status, render: (r) => statusBadge("subscription", r.sub.status) },
      { key: "registered", label: "Registered", sort: (r) => r.registeredAt, csv: (r) => r.registeredAt.slice(0, 10), render: (r) => html`<span class="nowrap">${date(r.registeredAt)}</span>` },
      { key: "activity", label: "Last activity", sort: (r) => r.lastActivityAt, csv: (r) => r.lastActivityAt, render: (r) => html`<span class="nowrap">${relative(r.lastActivityAt)}</span>` },
    ],
    rowActions: (r) => [
      { label: "View details", icon: "arrow-right", href: `#/businesses/${r.id}` },
      { label: "Manage subscription", icon: "repeat", permission: "subscriptions.manage", onSelect: () => changePlan(r.sub.id) },
      { label: "Review activity", icon: "history", href: `#/businesses/${r.id}/activity` },
      { label: "Request support access", icon: "key-round", permission: "support.access", onSelect: () => requestSupportAccess(r.id) },
      "separator",
      r.status === "suspended"
        ? { label: "Reactivate business", icon: "circle-play", permission: "businesses.suspend", onSelect: () => reactivateBusiness(r.id) }
        : { label: "Suspend business", icon: "ban", danger: true, permission: "businesses.suspend", onSelect: () => suspendBusiness(r.id) },
    ],
  };
  presetFilters(config.id, config, query);
  const table = dataTable(config);

  return {
    title: "Businesses",
    crumbs: [["Businesses"]],
    html: html`
      ${pageHeader({ title: "Businesses", description: "Every customer of the platform. A business owns one or more workspaces and has one subscription." })}
      ${metricStrip([
        { label: "All businesses", value: number(rows.length), hint: `${number(rows.reduce((t, r) => t + r.workspaces, 0))} workspaces` },
        { label: "Active", value: number(count((r) => r.status === "active")), hint: "Business status" },
        { label: "Suspended", value: number(count((r) => r.status === "suspended")), hint: "Access blocked" },
        { label: "In trial", value: number(count((r) => r.sub.status === "trialing")), hint: `${trialsEnding(7).length} end within 7 days` },
        { label: "Past due", value: number(count((r) => r.sub.status === "past_due")), hint: "Unpaid invoice" },
      ])}
      ${table.html}`,
    mount: table.mount,
  };
}
