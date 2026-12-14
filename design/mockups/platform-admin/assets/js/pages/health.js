/** System health: is anything broken, since when, and what was done about it. */
import { chart } from "../components/charts.js";
import { openDrawer, perform } from "../components/overlays.js";
import { badge, button, callout, kv, metricStrip, pageHeader, panel, statusBadge, timeline, icon } from "../components/ui.js";
import { healthSeries } from "../data/operations.js";
import { openIncidents, systemStatus } from "../selectors.js";
import { store } from "../store.js";
import { DEMO_NOW, dateTime, number, shortDate, time, addDays } from "../utils/format.js";
import { html, raw } from "../utils/html.js";

const RANGES = [["24h", "24 hours"], ["7d", "7 days"], ["30d", "30 days"]];
let range = "24h";

const uptimeStrip = (service) => {
  const bad = new Map(service.badDays);
  return html`<span class="uptime" role="img" aria-label="${service.name}: ${service.uptime}% uptime over 90 days, ${service.badDays.length} days with problems">${Array.from({ length: 90 }, (_, i) => {
    const ago = 89 - i;
    const state = bad.get(ago);
    return raw(`<i${state ? ` data-state="${state}"` : ""} title="${shortDate(addDays(DEMO_NOW.toISOString(), -ago))}: ${state ?? "operational"}"></i>`);
  })}</span>`;
};

const duration = (i) => {
  const minutes = Math.round((new Date(i.resolvedAt ?? DEMO_NOW) - new Date(i.startedAt)) / 60_000);
  return minutes >= 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes} min`;
};

function openIncident(id) {
  const incident = store.state.incidents.find((i) => i.id === id);
  openDrawer({
    title: incident.title,
    subtitle: `${incident.id} · ${incident.severity} · ${duration(incident)}${incident.resolvedAt ? "" : " so far"}`,
    body: html`<div class="row-wrap">${statusBadge("incident", incident.status)}${incident.services.map((s) => badge(store.state.services.find((x) => x.id === s).name, "plain"))}</div>
      ${kv([["Started", dateTime(incident.startedAt)], ["Resolved", incident.resolvedAt ? dateTime(incident.resolvedAt) : "Not yet"]])}
      <div><div class="section-title">Updates</div>${timeline(incident.updates.map((u) => ({ icon: "message-square", tone: u.state === "resolved" ? "success" : "info", title: u.text, meta: `${dateTime(u.at)} · ${u.state}` })))}</div>`,
  });
}

export function healthPage() {
  const s = store.state;
  const series = healthSeries(range);
  const labels = series.map((p) => (range === "24h" ? time(p.at) : shortDate(p.at)));
  const status = systemStatus();
  const incidents = openIncidents();
  const latest = series.at(-1);
  const average = (key) => series.reduce((t, p) => t + p[key], 0) / series.length;
  const queue = s.jobs.filter((j) => ["pending", "delayed", "running"].includes(j.status)).length;
  const rate = (list, ok) => (list.length ? `${((list.filter(ok).length / list.length) * 100).toFixed(1)}%` : "—");
  const rangeLabel = RANGES.find((r) => r[0] === range)[1];

  return {
    title: "System Health",
    crumbs: [["System Health"]],
    html: html`${pageHeader({
      title: "System Health",
      description: `Checked ${time(DEMO_NOW.toISOString())} UTC. Sample measurements.`,
      actions: html`<div class="segmented" role="group" aria-label="Chart range">${RANGES.map(([id, label]) => html`<button type="button" data-action="range" data-arg="${id}" aria-pressed="${range === id}">${label}</button>`)}</div>${button({ label: "Run checks", icon: "rotate-cw", action: "check" })}`,
    })}
      ${callout(status.tone === "success" ? "success" : status.tone === "danger" ? "danger" : "warning", status.tone === "success" ? "circle-check" : "triangle-alert", html`<strong>${status.label}.</strong> <span class="secondary">${incidents.length ? `${incidents.length} open incident: ${incidents[0].title}.` : "No open incidents."}</span>`, incidents.length ? button({ label: "View incident", size: "sm", action: "incident", arg: incidents[0].id }) : "")}
      ${metricStrip([
        { label: "API availability", value: `${s.services[0].uptime}%`, hint: "Last 90 days" },
        { label: "Latency p95", value: `${latest.p95} ms`, hint: `p50 ${latest.p50} ms` },
        { label: "Error rate", value: `${latest.errorRate}%`, hint: `${average("errorRate").toFixed(2)}% average` },
        { label: "Queue depth", value: number(queue), hint: `${s.jobs.filter((j) => j.status === "dead").length} dead letter`, href: "#/jobs" },
        { label: "Webhook success", value: rate(s.webhooks, (w) => w.status === "delivered"), hint: `${s.webhooks.length} recent`, href: "#/webhooks" },
        { label: "Email jobs done", value: rate(s.jobs.filter((j) => j.queue === "email" && ["completed", "failed", "dead"].includes(j.status)), (j) => j.status === "completed"), hint: "Of finished jobs" },
      ])}
      <div class="grid cols-2">
        ${panel({ title: "API latency", description: `Milliseconds, ${rangeLabel}`, body: chart({ type: "line", labels, series: [{ label: "p50", data: series.map((p) => p.p50) }, { label: "p95", data: series.map((p) => p.p95) }], format: (n) => `${n} ms`, axis: (n) => `${n}`, summary: `API latency over ${rangeLabel}` }) })}
        ${panel({ title: "Error rate", description: `Share of requests answered with a server error, ${rangeLabel}`, body: chart({ type: "line", area: true, labels, series: [{ label: "Error rate", data: series.map((p) => p.errorRate) }], format: (n) => `${Number(n).toFixed(2)}%`, axis: (n) => `${n}%`, summary: `Server error rate over ${rangeLabel}` }) })}
      </div>
      ${panel({ title: "Components", description: "One bar per day, last 90 days", flush: true, body: html`<ul class="components">${s.services.map((x) => html`<li><span class="component-name">${icon(x.icon, "muted")}<span class="stack-0"><span class="medium">${x.name}</span><span class="xsmall muted">${x.detail}</span></span></span>${uptimeStrip(x)}<span class="num small nowrap">${x.uptime}%</span>${statusBadge("health", x.status)}</li>`)}</ul>` })}
      ${panel({ title: "Recent incidents", flush: true, body: html`<ul class="list">${s.incidents.map((i) => html`<li><button type="button" class="row-button" data-action="incident" data-arg="${i.id}"><span class="grow"><span class="medium">${i.title}</span><span class="xsmall muted block">${dateTime(i.startedAt)} · ${duration(i)} · ${i.severity}</span></span>${statusBadge("incident", i.status)}${icon("chevron-right", "muted")}</button></li>`)}</ul>` })}`,
    actions: {
      range: (value) => {
        range = value;
        store.emit();
      },
      check: () => perform(() => {}, "Checks finished", status.tone === "success" ? "All components answered." : status.label),
      incident: openIncident,
    },
  };
}
