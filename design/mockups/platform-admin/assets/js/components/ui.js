/** Presentational building blocks. They take data and return markup; they hold no state. */
import { ICONS } from "../utils/icons.data.js";
import { store } from "../store.js";
import { initials, sentence } from "../utils/format.js";
import { html, raw } from "../utils/html.js";
import { hash } from "../data/random.js";

export function icon(name, className = "") {
  const node = ICONS[name] ?? ICONS["circle-help"];
  const body = node.map(([tag, attrs]) => `<${tag} ${Object.entries(attrs).map(([k, v]) => `${k}="${v}"`).join(" ")}/>`).join("");
  return raw(`<svg class="icon ${className}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`);
}

export const badge = (label, tone = "neutral", iconName = null) =>
  html`<span class="badge" data-tone="${tone}">${iconName ? icon(iconName) : ""}${label}</span>`;

/* One table of every status the portal shows: [label, tone, icon]. */
const STATUS = {
  business: { active: ["Active", "success", "circle-check"], suspended: ["Suspended", "danger", "ban"] },
  subscription: {
    trialing: ["Trialing", "info", "hourglass"], active: ["Active", "success", "circle-check"], past_due: ["Past due", "warning", "triangle-alert"],
    paused: ["Paused", "neutral", "pause"], canceled: ["Canceled", "neutral", "circle-x"], expired: ["Expired", "neutral", "clock"],
  },
  payment: { succeeded: ["Succeeded", "success", "check"], failed: ["Failed", "danger", "x"], pending: ["Pending", "warning", "clock"], refunded: ["Refunded", "violet", "undo-2"], partially_refunded: ["Partly refunded", "violet", "undo-2"] },
  invoice: { paid: ["Paid", "success", "check"], open: ["Open", "warning", "clock"], void: ["Void", "neutral", "circle-x"], uncollectible: ["Uncollectible", "danger", "x"] },
  user: { active: ["Active", "success", "circle-check"], disabled: ["Disabled", "neutral", "ban"], locked: ["Locked", "danger", "lock"], pending: ["Pending", "warning", "clock"] },
  membership: { active: ["Active", "success", "circle-check"], deactivated: ["Deactivated", "neutral", "ban"] },
  plan: { active: ["Active", "success", "circle-check"], draft: ["Draft", "warning", "pencil"], archived: ["Archived", "neutral", "archive"] },
  version: { published: ["Current", "success", "circle-check"], superseded: ["Previous", "neutral", "history"], draft: ["Draft", "warning", "pencil"] },
  coupon: { active: ["Active", "success", "circle-check"], disabled: ["Disabled", "neutral", "ban"], expired: ["Expired", "neutral", "clock"], scheduled: ["Scheduled", "info", "calendar"], exhausted: ["Used up", "warning", "circle-slash"] },
  availability: { ga: ["Generally available", "success", "circle-check"], beta: ["Beta", "info", "flask-conical"], preview: ["Private preview", "violet", "eye"], planned: ["Planned", "neutral", "calendar"] },
  provider: { enabled: ["Enabled", "success", "circle-check"], disabled: ["Disabled", "neutral", "ban"], not_configured: ["Not configured", "warning", "circle-dashed"] },
  health: { operational: ["Operational", "success", "circle-check"], healthy: ["Healthy", "success", "circle-check"], degraded: ["Degraded", "warning", "triangle-alert"], outage: ["Outage", "danger", "octagon-x"], down: ["Down", "danger", "octagon-x"], failing: ["Failing", "danger", "triangle-alert"], unknown: ["Not checked", "neutral", "circle-help"], none: ["None", "neutral", "minus"] },
  incident: { investigating: ["Investigating", "danger", "search"], identified: ["Identified", "warning", "crosshair"], monitoring: ["Monitoring", "info", "eye"], resolved: ["Resolved", "success", "circle-check"] },
  connection: { connected: ["Connected", "success", "circle-check"], expired: ["Expired", "warning", "clock"], error: ["Error", "danger", "triangle-alert"] },
  template: { published: ["Published", "success", "circle-check"], draft: ["Unpublished changes", "warning", "pencil"] },
  announcement: { draft: ["Draft", "neutral", "pencil"], scheduled: ["Scheduled", "info", "calendar"], published: ["Published", "success", "circle-check"], archived: ["Archived", "neutral", "archive"] },
  priority: { info: ["Information", "neutral", "info"], important: ["Important", "warning", "circle-alert"], critical: ["Critical", "danger", "triangle-alert"], low: ["Low", "neutral", "arrow-down"], normal: ["Normal", "neutral", "minus"], high: ["High", "warning", "arrow-up"], urgent: ["Urgent", "danger", "chevrons-up"] },
  job: { pending: ["Pending", "neutral", "clock"], running: ["Running", "info", "loader-circle"], completed: ["Completed", "success", "circle-check"], failed: ["Failed", "danger", "x"], delayed: ["Delayed", "warning", "hourglass"], dead: ["Dead letter", "danger", "octagon-x"], cancelled: ["Canceled", "neutral", "circle-x"] },
  webhook: { delivered: ["Delivered", "success", "check"], failed: ["Failed", "danger", "x"], retrying: ["Retrying", "warning", "rotate-cw"], pending: ["Queued", "neutral", "clock"] },
  ticket: { open: ["Open", "info", "circle-dot"], pending: ["Waiting on customer", "warning", "clock"], on_hold: ["On hold", "neutral", "pause"], solved: ["Solved", "success", "circle-check"], closed: ["Closed", "neutral", "archive"] },
  access: { pending_approval: ["Awaiting approval", "warning", "clock"], active: ["Active", "success", "key-round"], expired: ["Expired", "neutral", "clock"], revoked: ["Revoked", "neutral", "ban"], denied: ["Denied", "danger", "x"] },
  admin: { active: ["Active", "success", "circle-check"], invited: ["Invited", "info", "send"], suspended: ["Suspended", "danger", "ban"] },
  result: { success: ["Success", "success", "check"], failure: ["Failed", "warning", "x"], denied: ["Denied", "danger", "shield-x"] },
};

export function statusLabel(kind, value) {
  return STATUS[kind]?.[value]?.[0] ?? sentence(value);
}
export function statusBadge(kind, value) {
  const [label, tone, iconName] = STATUS[kind]?.[value] ?? [sentence(value), "neutral", null];
  return badge(label, tone, iconName);
}
export const statusOptions = (kind) => Object.entries(STATUS[kind]).map(([value, [label]]) => [value, label]);

export const avatar = (name, { square = false, size = "" } = {}) =>
  html`<span class="avatar" ${square ? raw("data-square") : ""} data-size="${size}" data-hue="${hash(name) % 6}" aria-hidden="true">${initials(name)}</span>`;

/** Two-line cell: avatar, title (optionally a link) and a secondary line. */
export function identity(name, secondary, { href, square = false, size = "", noAvatar = false } = {}) {
  return html`<span class="cell-main">${noAvatar ? "" : avatar(name, { square, size })}<span class="t">${href ? html`<a class="title" href="${href}" title="${name}">${name}</a>` : html`<strong title="${name}">${name}</strong>`}${secondary ? html`<span title="${typeof secondary === "string" ? secondary : ""}">${secondary}</span>` : ""}</span></span>`;
}

/**
 * A button or link styled as one. A `permission` the previewed role lacks leaves it visible but
 * inert, with the reason in a tooltip, so people can see what exists and why they cannot use it.
 */
export function button({ label, icon: iconName, variant = "", size = "", action, arg, href, type = "button", disabled = false, tip, permission, ariaLabel, attrs = "" }) {
  const denied = permission && !store.can(permission);
  const off = disabled || denied;
  const reason = denied ? "Your role does not allow this" : tip;
  const classes = `btn ${variant ? `btn-${variant}` : ""} ${size === "sm" ? "btn-sm" : ""} ${!label ? "btn-icon" : ""}`;
  const inner = html`${iconName ? icon(iconName) : ""}${label ?? ""}`;
  const name = ariaLabel ?? (!label ? tip : null);
  const common = html`class="${classes}" ${name ? raw(`aria-label="${name.replace(/"/g, "&quot;")}"`) : ""} ${reason ? html`data-tip="${reason}"` : ""} ${raw(attrs)}`;
  if (href && !off) return html`<a ${common} href="${href}">${inner}</a>`;
  return html`<button type="${type}" ${common} ${action && !off ? html`data-action="${action}"` : ""} ${arg !== undefined ? html`data-arg="${arg}"` : ""} ${off ? raw('aria-disabled="true"') : ""}>${inner}</button>`;
}

export function pageHeader({ title, description, actions, leading, meta, badges }) {
  return html`<div class="page-head">
    <div class="titles">
      <div class="entity-head">${leading ?? ""}<div class="grow">
        <h1>${title}${badges ?? ""}</h1>
        ${description ? html`<p>${description}</p>` : ""}
        ${meta ? html`<div class="entity-meta">${meta}</div>` : ""}
      </div></div>
    </div>
    ${actions ? html`<div class="page-actions">${actions}</div>` : ""}
  </div>`;
}

export const metricStrip = (items, label = "Summary") => html`<section class="metrics" aria-label="${label}">${items.map((m) => {
  const body = html`<span class="k">${m.label}</span><span class="v">${m.value}</span><span class="d">${m.trend ? html`<span class="${m.trend.good ? "up" : "down"}">${icon(m.trend.up ? "arrow-up-right" : "arrow-down-right")}</span><span class="${m.trend.good ? "up" : "down"}">${m.trend.text}</span>` : ""}${m.hint ?? ""}</span>`;
  return m.href ? html`<a class="metric" href="${m.href}">${body}</a>` : html`<div class="metric">${body}</div>`;
})}</section>`;

export function panel({ title, description, actions, body, flush = false, footer, className = "", id }) {
  return html`<section class="panel ${className}" ${id ? html`id="${id}"` : ""}>
    ${title ? html`<header class="panel-head"><div><h2>${title}</h2>${description ? html`<p>${description}</p>` : ""}</div>${actions ? html`<div class="row-wrap">${actions}</div>` : ""}</header>` : ""}
    <div class="panel-body ${flush ? "flush" : ""}">${body}</div>
    ${footer ? html`<footer class="panel-foot">${footer}</footer>` : ""}
  </section>`;
}

export const kv = (pairs) => html`<dl class="kv">${pairs.filter(Boolean).map(([k, v]) => html`<dt>${k}</dt><dd>${v ?? "—"}</dd>`)}</dl>`;

export function progress({ label, used, limit, unit = "", tone }) {
  const unlimited = limit === "unlimited";
  const ratio = unlimited || !limit ? 0 : used / limit;
  const barTone = tone ?? (ratio > 1 ? "danger" : ratio >= 0.85 ? "warning" : "primary");
  const format = (n) => new Intl.NumberFormat("en-US").format(n);
  const text = limit === 0 ? "Not included" : unlimited ? `${format(used)} of unlimited` : `${format(used)} of ${format(limit)}`;
  const note = ratio > 1 ? "Over limit" : ratio >= 0.85 ? "Near limit" : "";
  return html`<div class="usage"><div class="top"><span class="medium">${label}</span><span class="num secondary">${text}${unit ? ` ${unit}` : ""}${note ? html` · <strong>${note}</strong>` : ""}</span></div>
    <div class="bar" role="progressbar" aria-label="${label}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.min(100, Math.round(ratio * 100))}" aria-valuetext="${text}"><span data-tone="${barTone}" style="width:${Math.min(100, Math.round(ratio * 100))}%"></span></div></div>`;
}

export const timeline = (items) =>
  items.length
    ? html`<ol class="timeline">${items.map((i) => html`<li><span class="mark" data-tone="${i.tone ?? "neutral"}">${icon(i.icon ?? "circle")}</span><div><div class="what">${i.title}</div><div class="meta">${i.meta}</div>${i.body ?? ""}</div></li>`)}</ol>`
    : emptyState({ icon: "history", title: "Nothing yet", text: "Events appear here as they happen." });

export const emptyState = ({ icon: iconName = "inbox", title, text, action }) =>
  html`<div class="state"><span class="state-icon">${icon(iconName)}</span><h3>${title}</h3>${text ? html`<p>${text}</p>` : ""}${action ? html`<div class="row-wrap">${action}</div>` : ""}</div>`;

export const errorState = () =>
  html`<div class="panel"><div class="state" role="alert"><span class="state-icon">${icon("cloud-off")}</span><h2>This page did not load</h2><p>The request failed. Nothing was changed. Reference <span class="mono">req_demo_5f3a91</span>.</p>
  <div class="row-wrap">${button({ label: "Try again", icon: "rotate-cw", variant: "primary", action: "retry-page" })}</div></div></div>`;

export const deniedState = (roleName) =>
  html`<div class="panel"><div class="state"><span class="state-icon">${icon("shield-x")}</span><h2>You don’t have access to this page</h2>
  <p>The ${roleName} role does not include this area. Ask a Super Admin to change your role.</p>
  <div class="row-wrap">${button({ label: "Go to overview", href: "#/overview", variant: "primary" })}${button({ label: "Change preview role", action: "prototype-controls" })}</div></div></div>`;

export const notFoundState = (what, backHref) =>
  html`<div class="panel"><div class="state"><span class="state-icon">${icon("search-x")}</span><h1>${what} not found</h1><p>It may have been removed, or the demo data was reset.</p><div class="row-wrap">${button({ label: "Back to the list", href: backHref, variant: "primary" })}</div></div></div>`;

const bar = (width, height = 12) => html`<span class="skeleton" style="width:${width};height:${height}px"></span>`;

/** Skeletons shaped like the two page layouts, so nothing jumps when content arrives. */
export function pageSkeleton(kind = "list") {
  const head = html`<div class="page-head"><div class="stack-sm">${bar("180px", 20)}${bar("320px")}</div>${bar("120px", 36)}</div>`;
  const rows = html`<div class="panel"><div class="panel-body stack">${Array.from({ length: 8 }, (_, i) => html`<div class="row">${bar("32px", 32)}<div class="grow stack-sm">${bar(`${34 + ((i * 7) % 30)}%`)}${bar("22%", 8)}</div>${bar("64px")}</div>`)}</div></div>`;
  const body = kind === "detail"
    ? html`<div class="grid cols-main"><div class="panel"><div class="panel-body stack">${bar("40%", 16)}${bar("90%")}${bar("80%")}${bar("85%")}${bar("60%")}</div></div><div class="panel"><div class="panel-body stack">${bar("60%", 16)}${bar("90%")}${bar("70%")}</div></div></div>`
    : html`<div class="metrics">${Array.from({ length: 4 }, () => html`<div class="metric">${bar("60%")}${bar("40%", 24)}${bar("50%", 10)}</div>`)}</div>${rows}`;
  return html`<div class="stack" aria-busy="true"><span class="sr-only" role="status">Loading</span>${head}${body}</div>`;
}

/** Tabs that are links, so each has its own address and Back works. */
export const linkTabs = (items, active, label) =>
  html`<nav class="tabs" aria-label="${label}">${items.map((t) => html`<a href="${t.href}" ${t.id === active ? raw('aria-current="page"') : ""}>${t.label}${t.count !== undefined ? html`<span class="count">${t.count}</span>` : ""}</a>`)}</nav>`;

export const callout = (tone, iconName, body, actions) =>
  html`<div class="callout" data-tone="${tone}">${icon(iconName)}<div class="grow">${body}</div>${actions ? html`<div class="row-wrap">${actions}</div>` : ""}</div>`;
