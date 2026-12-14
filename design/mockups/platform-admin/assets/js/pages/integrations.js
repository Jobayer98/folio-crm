/**
 * Platform provider configuration: the platform's own app credentials with each provider.
 * A customer connection (a business authorizing its own account) is listed separately.
 */
import { input } from "../components/forms.js";
import { confirmAction, openModal, perform, toast } from "../components/overlays.js";
import { dataTable } from "../components/table.js";
import { button, callout, emptyState, identity, kv, linkTabs, metricStrip, notFoundState, pageHeader, panel, statusBadge, statusOptions, timeline } from "../components/ui.js";
import { business, connectedBusinessCount, connectionsOfProvider, provider, user, workspace } from "../selectors.js";
import { store } from "../store.js";
import { copyText } from "../utils/dom.js";
import { date, dateTime, maskSecret, nowIso, number, relative } from "../utils/format.js";
import { html } from "../utils/html.js";

const change = (id, mutate, action, extra = {}) => store.update((state) => {
  mutate(state.providers.find((p) => p.id === id));
  store.audit({ action, resourceType: "integration_provider", resourceId: id, ...extra });
});

export function providersPage() {
  const rows = store.state.providers.map((p) => ({ ...p, connected: connectedBusinessCount(p.id) }));
  const table = dataTable({
    id: "providers",
    label: "Integration providers",
    rows,
    pageSize: 25,
    search: { placeholder: "Search providers", text: (r) => `${r.name} ${r.category}` },
    filters: [{ key: "status", label: "Configuration", options: statusOptions("provider"), value: (r) => r.status }],
    rowHref: (r) => `#/integrations/${r.id}`,
    rowName: (r) => r.name,
    columns: [
      { key: "name", label: "Provider", hideable: false, sort: (r) => r.name, render: (r) => identity(r.name, r.category, { href: `#/integrations/${r.id}`, square: true }) },
      { key: "status", label: "Configuration", sort: (r) => r.status, render: (r) => statusBadge("provider", r.status) },
      { key: "health", label: "Connection health", sort: (r) => r.health, render: (r) => statusBadge("health", r.health) },
      { key: "webhooks", label: "Webhooks", sort: (r) => r.webhookHealth, render: (r) => statusBadge("health", r.webhookHealth) },
      { key: "connected", label: "Connected businesses", num: true, sort: (r) => r.connected, render: (r) => number(r.connected) },
      { key: "last", label: "Last success", sort: (r) => r.lastSuccessAt ?? "", render: (r) => html`<span class="nowrap">${relative(r.lastSuccessAt)}</span>` },
    ],
    rowActions: (r) => [{ label: "Open provider", icon: "arrow-right", href: `#/integrations/${r.id}` }, { label: "Webhook logs", icon: "webhook", href: `#/webhooks?provider=${r.id}` }],
  });
  return {
    title: "Integration Providers",
    crumbs: [["Integration Providers"]],
    html: html`${pageHeader({ title: "Integration Providers", description: "The platform’s own credentials with each provider. Businesses connect their accounts from inside their workspaces." })}
      ${metricStrip([
        { label: "Enabled", value: number(rows.filter((r) => r.status === "enabled").length), hint: `of ${rows.length} providers` },
        { label: "Degraded", value: number(rows.filter((r) => r.health === "degraded" || r.health === "down").length), hint: "Connection health" },
        { label: "Customer connections", value: number(store.state.connections.length), hint: "Across all workspaces" },
        { label: "Connections in error", value: number(store.state.connections.filter((c) => c.status !== "connected").length), hint: "Customer must reconnect" },
      ])}
      ${table.html}`,
    mount: table.mount,
  };
}

function testConnection(p) {
  perform(() => change(p.id, (r) => {
    if (r.health !== "degraded") {
      r.health = "healthy";
      r.lastSuccessAt = nowIso();
    }
  }, "provider.connection_tested", { result: p.health === "degraded" ? "failure" : "success" }), null);
  if (store.prefs.fail) return;
  if (p.health === "degraded") toast("The test call failed", { tone: "danger", detail: `${p.name} answered 503 Service Unavailable.` });
  else toast("Connection works", { detail: `${p.name} answered in 240 ms.` });
}

function configure(p, rotating) {
  openModal({
    title: rotating ? `Rotate the ${p.name} client secret` : `Configure ${p.name}`,
    description: rotating ? "Create the new secret in the provider’s console first. The old one stops working when you save." : "Copy these from the app you registered with the provider.",
    submitLabel: rotating ? "Rotate secret" : "Save configuration",
    danger: rotating,
    body: html`${callout("warning", "triangle-alert", html`<span class="small"><strong>Prototype:</strong> do not paste a real secret. Type any 12 characters.</span>`)}
      ${rotating || p.kind !== "oauth" ? "" : input({ name: "clientId", label: "Client ID", required: true, attrs: 'maxlength="80" autocomplete="off"' })}
      ${input({ name: "secret", label: p.kind === "oauth" ? "Client secret" : "API key", type: "password", required: true, attrs: 'minlength="12" maxlength="120" autocomplete="off"', hint: "Stored encrypted and never shown again." })}`,
    onSubmit: ({ clientId, secret }) => {
      const last4 = secret.slice(-4);
      change(p.id, (r) => {
        if (clientId) r.clientId = clientId;
        r.secretLast4 = last4;
        r.secretRotatedAt = nowIso();
        if (!rotating) Object.assign(r, { status: "enabled", health: "unknown", webhookSecretLast4: "7b3d" });
      }, rotating ? "provider.secret_rotated" : "provider.configured", { after: { secret: `••••${last4}` }, before: rotating ? { secret: `••••${p.secretLast4}` } : null });
      toast(rotating ? "Secret rotated" : `${p.name} configured`, { detail: "Run a connection test to confirm." });
    },
  });
}

function setEnabled(p, enabled) {
  confirmAction({
    title: `${enabled ? "Enable" : "Disable"} ${p.name}?`,
    confirmLabel: enabled ? "Enable provider" : "Disable provider",
    danger: !enabled,
    impact: enabled
      ? ["Businesses can connect their accounts again.", "Existing connections resume syncing."]
      : [`${connectedBusinessCount(p.id)} connected businesses stop syncing now.`, "Incoming webhooks are rejected.", "Customer connections are kept and resume if you enable it again."],
    reason: { placeholder: "Why" },
    onConfirm: ({ note }) => {
      change(p.id, (r) => {
        r.status = enabled ? "enabled" : "disabled";
      }, enabled ? "provider.enabled" : "provider.disabled", { reason: note });
      toast(`${p.name} ${enabled ? "enabled" : "disabled"}`);
    },
  });
}

const copyRow = (value) => html`<div class="copy-field"><code title="${value}">${value}</code>${button({ icon: "copy", size: "sm", action: "copy", arg: value, ariaLabel: "Copy", tip: "Copy" })}</div>`;

export function providerDetailPage({ params }) {
  const p = provider(params.id);
  if (!p) return { title: "Provider not found", crumbs: [["Integration Providers", "#/integrations"], ["Not found"]], html: notFoundState("Provider", "#/integrations") };
  const tab = ["webhooks", "connections", "logs"].includes(params.tab) ? params.tab : "configuration";
  const connections = connectionsOfProvider(p.id);
  const deliveries = store.state.webhooks.filter((w) => w.providerId === p.id);
  const configured = p.status !== "not_configured";

  const configuration = () => configured ? html`<div class="grid cols-2 align-start">
    ${panel({ title: p.kind === "oauth" ? "OAuth application" : "API credentials", actions: button({ label: "Rotate secret", size: "sm", icon: "key-round", action: "rotate", permission: "integrations.manage" }), body: kv([
      p.clientId ? [p.kind === "oauth" ? "Client ID" : "Publishable key", html`<span class="mono">${p.clientId}</span>`] : null,
      [p.kind === "oauth" ? "Client secret" : "Secret key", html`<span class="mono" aria-label="Hidden secret ending ${p.secretLast4}">${maskSecret(p.secretLast4)}</span>`],
      ["Last rotated", date(p.secretRotatedAt)], ["Scopes", html`<div class="chips">${p.scopes.map((s) => html`<span class="chip mono">${s}</span>`)}</div>`],
    ]) })}
    ${panel({ title: "Callback URLs", description: "Register these with the provider", body: p.callbackUrls.length ? html`<div class="stack-sm">${p.callbackUrls.map(copyRow)}</div>` : html`<p class="small muted">${p.name} uses an API key, so there is no OAuth callback.</p>` })}
  </div>` : panel({ body: emptyState({ icon: "plug", title: `${p.name} is not configured`, text: "Register an app with the provider, then add its credentials here. Businesses cannot connect until then.", action: button({ label: "Configure provider", variant: "primary", action: "configure", permission: "integrations.manage" }) }) });

  const webhooks = () => html`<div class="grid cols-main align-start">
    ${panel({ title: "Recent deliveries", actions: html`<a class="small" href="#/webhooks?provider=${p.id}">All in webhook logs</a>`, flush: true, body: deliveries.length ? html`<ul class="list">${deliveries.slice(0, 8).map((w) => html`<li><a class="row-link" href="#/webhooks/${w.id}"><span class="grow"><span class="medium mono">${w.eventType}</span><span class="xsmall muted block">${business(w.businessId).name} · ${relative(w.at)}</span></span><span class="num small">${w.httpStatus}</span>${statusBadge("webhook", w.status)}</a></li>`)}</ul>` : emptyState({ icon: "webhook", title: "No deliveries" }) })}
    ${panel({ title: "Endpoint", actions: statusBadge("health", p.webhookHealth), body: configured ? html`<div class="stack-sm">${copyRow(p.webhookUrl)}${kv([["Signing secret", html`<span class="mono">${maskSecret(p.webhookSecretLast4)}</span>`], ["Events", html`<div class="chips">${p.webhookEvents.map((e) => html`<span class="chip mono">${e}</span>`)}</div>`]])}</div>` : html`<p class="small muted">Available after configuration.</p>` })}
  </div>`;

  const customers = () => html`${callout("neutral", "info", html`<span class="small">Each row is a <strong>customer connection</strong> made inside a workspace. Tokens are never shown here.</span>`)}
    ${panel({ flush: true, body: connections.length ? html`<div class="table-wrap" tabindex="0" role="region" aria-label="Customer connections"><table class="table stack-table"><thead><tr><th scope="col">Business</th><th scope="col">Workspace</th><th scope="col">Connected by</th><th scope="col">Status</th><th scope="col">Connected</th><th scope="col">Last sync</th></tr></thead><tbody>${connections.map((c) => html`<tr><td class="cell-primary">${identity(business(c.businessId).name, null, { href: `#/businesses/${c.businessId}/integrations`, square: true, size: "sm" })}</td><td data-label="Workspace">${workspace(c.workspaceId).name}</td><td data-label="Connected by">${user(c.connectedByUserId).name}</td><td data-label="Status">${statusBadge("connection", c.status)}</td><td data-label="Connected" class="nowrap">${date(c.connectedAt)}</td><td data-label="Last sync" class="nowrap">${relative(c.lastSyncAt)}</td></tr>`)}</tbody></table></div>` : emptyState({ icon: "users", title: p.key === "stripe" || p.key === "postmark" ? "Platform-only provider" : "No connections", text: p.key === "stripe" || p.key === "postmark" ? "Businesses do not connect their own account to this provider." : "No business has connected yet." }) })}`;

  const logs = () => {
    const events = [
      ...store.state.audit.filter((a) => a.resourceId === p.id).map((a) => ({ at: a.at, icon: "scroll-text", title: a.action, meta: `${a.actorName}${a.reason ? ` · ${a.reason}` : ""}`, tone: a.result === "success" ? "neutral" : "danger" })),
      ...deliveries.filter((w) => w.status !== "delivered").map((w) => ({ at: w.at, icon: "triangle-alert", title: `Webhook ${w.status}: ${w.eventType}`, meta: `HTTP ${w.httpStatus}, ${w.attempts} attempts`, tone: "warning" })),
    ].sort((a, z) => z.at.localeCompare(a.at)).slice(0, 15);
    return panel({ title: "Operational log", description: "Configuration changes and failed deliveries", body: timeline(events.map((e) => ({ ...e, meta: `${dateTime(e.at)} · ${e.meta}` }))) });
  };

  return {
    title: p.name,
    crumbs: [["Integration Providers", "#/integrations"], [p.name]],
    html: html`${pageHeader({ title: p.name, badges: html`${statusBadge("provider", p.status)}${configured ? statusBadge("health", p.health) : ""}`, description: `${p.category}. ${configured ? `Last successful call ${relative(p.lastSuccessAt)}.` : "No calls yet."}`,
      actions: configured ? html`${button({ label: "Test connection", icon: "activity", action: "test", permission: "integrations.manage" })}${p.status === "disabled" ? button({ label: "Enable", icon: "power", variant: "primary", action: "enable", permission: "integrations.manage" }) : button({ label: "Disable", icon: "power-off", variant: "danger-soft", action: "disable", permission: "integrations.manage" })}` : "" })}
      ${p.health === "degraded" ? callout("warning", "triangle-alert", html`<strong>${p.name} is failing some calls.</strong> <span class="secondary">Retries are running.</span> <a href="#/health">See the incident</a>`) : ""}
      ${linkTabs([["configuration", "Configuration"], ["webhooks", "Webhooks"], ["connections", "Customer connections"], ["logs", "Operational logs"]].map(([id, label]) => ({ id, label, href: `#/integrations/${p.id}${id === "configuration" ? "" : `/${id}`}`, count: id === "connections" ? connections.length : undefined })), tab, "Provider sections")}
      ${{ configuration, webhooks, connections: customers, logs }[tab]()}`,
    actions: {
      test: () => testConnection(p),
      rotate: () => configure(p, true),
      configure: () => configure(p, false),
      enable: () => setEnabled(p, true),
      disable: () => setEnabled(p, false),
      copy: async (value) => {
        if (await copyText(value)) toast("Copied");
        else toast("Copy is blocked by the browser", { tone: "danger", detail: "Select the text and copy it." });
      },
    },
  };
}

