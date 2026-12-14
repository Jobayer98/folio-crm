/** The audit log. Read only: entries are never edited or deleted from the portal. */
import { hasOverlay, openDrawer, toast } from "../components/overlays.js";
import { dataTable, presetFilters } from "../components/table.js";
import { badge, kv, pageHeader, statusBadge, callout } from "../components/ui.js";
import { business } from "../selectors.js";
import { store } from "../store.js";
import { dateTime, sentence } from "../utils/format.js";
import { html } from "../utils/html.js";

const text = (value) => (value === null || value === undefined ? "—" : typeof value === "object" ? JSON.stringify(value) : String(value));

function diff(before, after) {
  const keys = [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])];
  if (!keys.length) return html`<p class="small muted">No field changes were recorded for this action.</p>`;
  return html`<table class="table diff"><thead><tr><th scope="col">Field</th><th scope="col">Before</th><th scope="col">After</th></tr></thead><tbody>${keys.map((key) => {
    const [a, b] = [text(before?.[key]), text(after?.[key])];
    return html`<tr data-changed="${a !== b}"><th scope="row" class="mono">${key}</th><td class="mono">${a}</td><td class="mono">${b}</td></tr>`;
  })}</tbody></table>`;
}

function showEntry(id) {
  const e = store.state.audit.find((x) => x.id === id);
  if (!e) {
    toast("Entry not found", { tone: "danger" });
    return;
  }
  openDrawer({
    title: sentence(e.action.replace(".", ": ")),
    subtitle: `${e.id} · ${dateTime(e.at)}`,
    body: html`<div class="row-wrap">${statusBadge("result", e.result)}${badge("Read only", "plain", "lock")}</div>
      ${kv([
        ["Actor", `${e.actorName} (${sentence(e.actorType).toLowerCase()})`], ["Action", html`<span class="mono">${e.action}</span>`], ["Resource type", sentence(e.resourceType)], ["Resource ID", html`<span class="mono">${e.resourceId}</span>`],
        ["Business", e.businessId ? html`<a href="#/businesses/${e.businessId}">${business(e.businessId)?.name ?? e.businessId}</a>` : "—"],
        ["IP address", html`<span class="mono">${e.ip}</span>`], ["Request ID", html`<span class="mono">${e.requestId}</span>`], ["Reason", e.reason ?? "None given"],
      ])}
      <div><div class="section-title">Before and after (sanitized)</div>${diff(e.before, e.after)}</div>
      <div><div class="section-title">Metadata</div><pre class="code" tabindex="0">${JSON.stringify(e.metadata, null, 2)}</pre></div>`,
    onClose: () => {
      if (!location.hash.startsWith("#/audit/")) return;
      history.replaceState(null, "", "#/audit");
      setTimeout(() => document.querySelector(`tr[data-href="#/audit/${id}"] a`)?.focus({ preventScroll: true }), 0);
    },
  });
}

export function auditPage({ params, query }) {
  const entries = store.state.audit;
  const unique = (key) => [...new Set(entries.map((e) => e[key]))].filter(Boolean).sort();
  const config = {
    id: "audit",
    label: "Audit log",
    rows: entries.map((e) => ({ ...e, businessName: e.businessId ? business(e.businessId)?.name ?? e.businessId : "" })),
    pageSize: 25,
    exportName: "audit-log",
    defaultSort: { key: "at", dir: "desc" },
    search: { placeholder: "Search actor, resource ID, request ID or IP", text: (r) => `${r.actorName} ${r.resourceId} ${r.requestId} ${r.ip} ${r.action} ${r.businessName}` },
    filters: [
      { key: "actor", label: "Actor", options: unique("actorName").map((v) => [v, v]), value: (r) => r.actorName },
      { key: "action", label: "Action", options: unique("action").map((v) => [v, v]), value: (r) => r.action },
      { key: "type", label: "Resource type", options: unique("resourceType").map((v) => [v, sentence(v)]), value: (r) => r.resourceType },
      { key: "result", label: "Result", options: [["success", "Success"], ["failure", "Failed"], ["denied", "Denied"]], value: (r) => r.result },
      { key: "business", label: "Business", options: [...store.state.businesses].sort((a, b) => a.name.localeCompare(b.name)).map((b) => [b.id, b.name]), value: (r) => r.businessId },
    ],
    dateFilter: { label: "Time", value: (r) => r.at },
    rowHref: (r) => `#/audit/${r.id}`,
    rowName: (r) => r.id,
    empty: { icon: "scroll-text", title: "No entries" },
    columns: [
      { key: "at", label: "Time", hideable: false, sort: (r) => r.at, csv: (r) => r.at, render: (r) => html`<a class="nowrap" href="#/audit/${r.id}">${dateTime(r.at)}</a>` },
      { key: "actor", label: "Actor", sort: (r) => r.actorName, csv: (r) => r.actorName, render: (r) => html`<span class="nowrap">${r.actorName}</span>` },
      { key: "action", label: "Action", sort: (r) => r.action, csv: (r) => r.action, render: (r) => html`<span class="mono nowrap">${r.action}</span>` },
      { key: "type", label: "Resource", sort: (r) => r.resourceType, csv: (r) => r.resourceType, render: (r) => html`<span class="nowrap">${sentence(r.resourceType)}</span>` },
      { key: "resource", label: "Resource ID", sort: (r) => r.resourceId, csv: (r) => r.resourceId, render: (r) => html`<span class="mono">${r.resourceId}</span>` },
      { key: "business", label: "Business", className: "max-sm", sort: (r) => r.businessName, csv: (r) => r.businessName, render: (r) => (r.businessName ? html`<span class="truncate">${r.businessName}</span>` : html`<span class="muted">—</span>`) },
      { key: "result", label: "Result", sort: (r) => r.result, csv: (r) => r.result, render: (r) => statusBadge("result", r.result) },
      { key: "ip", label: "IP address", hidden: true, sort: (r) => r.ip, csv: (r) => r.ip, render: (r) => html`<span class="mono">${r.ip}</span>` },
      { key: "request", label: "Request ID", hidden: true, csv: (r) => r.requestId, render: (r) => html`<span class="mono">${r.requestId}</span>` },
    ],
  };
  presetFilters(config.id, config, query);
  const table = dataTable(config);
  return {
    title: "Audit Logs",
    crumbs: [["Audit Logs"]],
    html: html`${pageHeader({ title: "Audit Logs", description: "Who did what, to which resource, and whether it worked." })}
      ${callout("neutral", "lock", html`<span class="small">Entries cannot be edited or removed here. Secrets and message content are never recorded. Retention: ${store.state.settings.retention.auditLogDays} days.</span>`)}
      ${table.html}`,
    mount: (root) => {
      table.mount(root);
      if (params.id && !hasOverlay()) queueMicrotask(() => showEntry(params.id));
    },
  };
}
