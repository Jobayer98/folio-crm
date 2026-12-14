/** Webhook deliveries in both directions, with sanitized payloads and replay. */
import { closeTop, confirmAction, hasOverlay, openDrawer, toast } from "../components/overlays.js";
import { dataTable, presetFilters } from "../components/table.js";
import { badge, button, kv, linkTabs, metricStrip, pageHeader, statusBadge, statusOptions } from "../components/ui.js";
import { business, provider } from "../selectors.js";
import { newId, store } from "../store.js";
import { dateTime, number, nowIso, relative } from "../utils/format.js";
import { html } from "../utils/html.js";

const party = (w) => (w.providerId ? provider(w.providerId).name : business(w.businessId).name);

function replay(id) {
  const hook = store.state.webhooks.find((w) => w.id === id);
  const incoming = hook.direction === "incoming";
  confirmAction({
    title: "Replay this delivery?",
    description: `${hook.eventType} · ${hook.id}`,
    confirmLabel: "Replay",
    tone: "warning",
    impact: [
      incoming ? "The stored event is processed again. Handlers ignore work already done." : `The same payload is sent again to ${business(hook.businessId).name}’s endpoint; their system may act on it twice.`,
      "A new delivery appears in this log.",
    ],
    onConfirm: () => {
      const ok = provider(hook.providerId)?.health !== "degraded";
      const copy = { ...structuredClone(hook), id: newId("whk"), at: nowIso(), attempts: 1, status: ok ? "delivered" : "failed", httpStatus: ok ? 200 : 503, durationMs: ok ? 210 : 5200, replayOf: hook.id, responseBody: ok ? { received: true } : { error: "upstream_unavailable" } };
      store.update((state) => {
        state.webhooks.unshift(copy);
        store.audit({ action: "webhook.replayed", resourceType: "webhook", resourceId: hook.id, businessId: hook.businessId, result: ok ? "success" : "failure", metadata: { replay: copy.id } });
      });
      if (ok) toast("Replayed successfully", { detail: copy.id });
      else toast("The replay failed", { tone: "danger", detail: `${party(hook)} answered 503. It is listed as ${copy.id}.` });
    },
  });
}

function showDelivery(id) {
  const w = store.state.webhooks.find((x) => x.id === id);
  if (!w) {
    toast("Delivery not found", { tone: "danger", detail: "It may have been removed, or the demo data was reset." });
    return;
  }
  const json = (value) => html`<pre class="code" tabindex="0">${JSON.stringify(value, null, 2)}</pre>`;
  const overlay = openDrawer({
    title: w.eventType,
    subtitle: `${w.direction === "incoming" ? "Incoming from" : "Outgoing to"} ${party(w)} · ${w.id}`,
    body: html`<div class="row-wrap">${statusBadge("webhook", w.status)}${badge(`HTTP ${w.httpStatus}`, w.httpStatus < 300 ? "success" : "danger")}${w.replayOf ? badge(`Replay of ${w.replayOf}`, "plain") : ""}</div>
      ${kv([["Time", dateTime(w.at)], ["Business", html`<a href="#/businesses/${w.businessId}">${business(w.businessId).name}</a>`], ["URL", html`<span class="mono">${w.url}</span>`], ["Attempts", w.attempts], ["Duration", `${number(w.durationMs)} ms`]])}
      <div><div class="section-title">Request headers</div>${json(w.requestHeaders)}</div>
      <div><div class="section-title">Request body (sanitized)</div>${json(w.requestBody)}</div>
      <div><div class="section-title">Response (sanitized)</div>${json(w.responseBody)}</div>`,
    footer: button({ label: "Replay delivery", icon: "rotate-cw", variant: "primary", permission: "operations.manage", attrs: "data-replay" }),
    onClose: () => {
      if (!location.hash.startsWith("#/webhooks/")) return;
      history.replaceState(null, "", "#/webhooks");
      setTimeout(() => document.querySelector(`tr[data-href="#/webhooks/${id}"] a`)?.focus({ preventScroll: true }), 0);
    },
  });
  overlay.querySelector("[data-replay]")?.addEventListener("click", (event) => {
    if (event.currentTarget.getAttribute("aria-disabled") === "true") return;
    closeTop();
    replay(id);
  });
}

export function webhooksPage({ params, query }) {
  const all = store.state.webhooks;
  const direction = ["incoming", "outgoing"].includes(query.get("direction")) ? query.get("direction") : "all";
  const rows = all.filter((w) => direction === "all" || w.direction === direction).map((w) => ({ ...w, party: party(w), businessName: business(w.businessId).name }));
  const config = {
    id: "webhooks",
    label: "Webhook deliveries",
    rows,
    pageSize: 25,
    exportName: "webhooks",
    defaultSort: { key: "at", dir: "desc" },
    search: { placeholder: "Search ID, event or business", text: (r) => `${r.id} ${r.eventType} ${r.businessName} ${r.party}` },
    filters: [
      { key: "provider", label: "Provider", options: store.state.providers.map((p) => [p.id, p.name]), value: (r) => r.providerId },
      { key: "event", label: "Event type", options: [...new Set(all.map((w) => w.eventType))].sort().map((e) => [e, e]), value: (r) => r.eventType },
      { key: "status", label: "Delivery", options: statusOptions("webhook"), value: (r) => r.status },
    ],
    dateFilter: { label: "Date", value: (r) => r.at },
    rowHref: (r) => `#/webhooks/${r.id}`,
    rowName: (r) => r.id,
    empty: { icon: "webhook", title: "No deliveries" },
    columns: [
      { key: "event", label: "Event", hideable: false, sort: (r) => r.eventType, csv: (r) => r.eventType, render: (r) => html`<span class="cell-main"><span class="t"><a class="title mono" href="#/webhooks/${r.id}">${r.eventType}</a><span class="mono">${r.id}</span></span></span>` },
      { key: "direction", label: "Direction", sort: (r) => r.direction, csv: (r) => r.direction, render: (r) => badge(r.direction === "incoming" ? "In" : "Out", "plain", r.direction === "incoming" ? "arrow-down-left" : "arrow-up-right") },
      { key: "party", label: "Provider or endpoint", className: "max-sm", sort: (r) => r.party, csv: (r) => r.party, render: (r) => html`<span class="truncate">${r.party}</span>` },
      { key: "business", label: "Business", className: "max-sm", sort: (r) => r.businessName, csv: (r) => r.businessName, render: (r) => html`<span class="truncate">${r.businessName}</span>` },
      { key: "status", label: "Delivery", sort: (r) => r.status, csv: (r) => r.status, render: (r) => statusBadge("webhook", r.status) },
      { key: "http", label: "HTTP", num: true, sort: (r) => r.httpStatus, csv: (r) => r.httpStatus, render: (r) => r.httpStatus },
      { key: "attempts", label: "Attempts", num: true, sort: (r) => r.attempts, csv: (r) => r.attempts, render: (r) => r.attempts },
      { key: "duration", label: "Duration", num: true, sort: (r) => r.durationMs, csv: (r) => r.durationMs, render: (r) => `${number(r.durationMs)} ms` },
      { key: "at", label: "Time", sort: (r) => r.at, csv: (r) => r.at, render: (r) => html`<span class="nowrap">${relative(r.at)}</span>` },
    ],
    rowActions: (r) => [{ label: "View delivery", icon: "arrow-right", href: `#/webhooks/${r.id}` }, { label: "Replay", icon: "rotate-cw", permission: "operations.manage", onSelect: () => replay(r.id) }],
  };
  presetFilters(config.id, config, query);
  const table = dataTable(config);
  const failed = all.filter((w) => w.status !== "delivered").length;

  return {
    title: "Webhook Logs",
    crumbs: [["Webhook Logs"]],
    html: html`${pageHeader({ title: "Webhook Logs", description: "What providers sent us and what we sent to businesses’ endpoints. Payload bodies are sanitized." })}
      ${metricStrip([
        { label: "Deliveries", value: number(all.length), hint: "In the retained window" },
        { label: "Delivered", value: `${(((all.length - failed) / all.length) * 100).toFixed(1)}%` },
        { label: "Retrying", value: number(all.filter((w) => w.status === "retrying").length) },
        { label: "Failed", value: number(all.filter((w) => w.status === "failed").length), hint: "Out of retries" },
      ])}
      ${linkTabs([["all", "All"], ["incoming", "Incoming"], ["outgoing", "Outgoing"]].map(([id, label]) => ({ id, label, href: `#/webhooks${id === "all" ? "" : `?direction=${id}`}`, count: id === "all" ? all.length : all.filter((w) => w.direction === id).length })), direction, "Direction")}
      ${table.html}`,
    mount: (root) => {
      table.mount(root);
      if (params.id && !hasOverlay()) queueMicrotask(() => showDelivery(params.id));
    },
  };
}
