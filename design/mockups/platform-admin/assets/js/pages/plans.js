/** Plan catalogue, comparison matrix and plan detail with version history. */
import { openDrawer } from "../components/overlays.js";
import { dataTable } from "../components/table.js";
import { badge, button, callout, emptyState, icon, identity, kv, linkTabs, metricStrip, notFoundState, pageHeader, panel, statusBadge, statusOptions } from "../components/ui.js";
import { ADDONS, ENTITLEMENTS, MODULES } from "../data/catalog.js";
import { admin, business, currentVersion, draftVersion, mrrOf, plan, subscribersOf } from "../selectors.js";
import { store } from "../store.js";
import { date, money, number, plural } from "../utils/format.js";
import { html, raw } from "../utils/html.js";
import { archivePlan, diffVersions, discardDraft, entitlementText, publishDraft, validateVersion } from "./shared/plan-model.js";

const mrrForPlan = (planId) => store.state.subscriptions.filter((s) => s.planId === planId).reduce((t, s) => t + mrrOf(s), 0);
const editLabel = (p) => (draftVersion(p) ? `Edit draft v${draftVersion(p).version}` : `New draft from v${currentVersion(p).version}`);

export function plansPage() {
  const rows = store.state.plans.map((p) => ({ ...p, version: currentVersion(p), draft: draftVersion(p), subscribers: subscribersOf(p.id).length, mrr: mrrForPlan(p.id) }));
  const table = dataTable({
    id: "plans",
    label: "Plans",
    rows,
    exportName: "plans",
    defaultSort: { key: "monthly", dir: "asc" },
    search: { placeholder: "Search plans", text: (r) => `${r.name} ${r.description}` },
    filters: [{ key: "status", label: "Status", options: statusOptions("plan"), value: (r) => r.status }],
    rowHref: (r) => `#/plans/${r.id}`,
    rowName: (r) => r.name,
    columns: [
      { key: "name", label: "Plan", hideable: false, sort: (r) => r.name, csv: (r) => r.name, render: (r) => identity(r.name, r.description, { href: `#/plans/${r.id}`, noAvatar: true }) },
      { key: "status", label: "Status", sort: (r) => r.status, csv: (r) => r.status, render: (r) => statusBadge("plan", r.status) },
      { key: "version", label: "Version", sort: (r) => r.version.version, csv: (r) => r.version.version, render: (r) => html`<span class="row nowrap">v${r.version.version}${r.draft && r.status !== "draft" ? badge(`v${r.draft.version} draft`, "warning") : ""}</span>` },
      { key: "monthly", label: "Monthly", num: true, sort: (r) => r.version.pricing.monthly, csv: (r) => r.version.pricing.monthly, render: (r) => money(r.version.pricing.monthly) },
      { key: "annual", label: "Annual", num: true, sort: (r) => r.version.pricing.annual, csv: (r) => r.version.pricing.annual, render: (r) => money(r.version.pricing.annual) },
      { key: "trial", label: "Trial", num: true, sort: (r) => r.version.trialDays, csv: (r) => r.version.trialDays, render: (r) => `${r.version.trialDays} d` },
      { key: "subscribers", label: "Subscribers", num: true, sort: (r) => r.subscribers, csv: (r) => r.subscribers, render: (r) => number(r.subscribers) },
      { key: "mrr", label: "MRR", num: true, sort: (r) => r.mrr, csv: (r) => Math.round(r.mrr), render: (r) => money(r.mrr) },
    ],
    rowActions: (r) => [
      { label: "View plan", icon: "arrow-right", href: `#/plans/${r.id}` },
      r.status !== "archived" && { label: editLabel(r), icon: "pencil", href: `#/plans/${r.id}/edit`, permission: "plans.manage" },
      { label: "Version history", icon: "history", href: `#/plans/${r.id}/versions` },
      r.draft && { label: `Publish v${r.draft.version}`, icon: "rocket", permission: "plans.publish", onSelect: () => publishDraft(r.id) },
      r.status === "active" && "separator",
      r.status === "active" && { label: "Archive plan", icon: "archive", danger: true, permission: "plans.publish", onSelect: () => archivePlan(r.id) },
    ],
  });

  return {
    title: "Plans & Packages",
    crumbs: [["Plans & Packages"]],
    html: html`${pageHeader({
      title: "Plans & Packages",
      description: "What can be bought. A subscription pins one published plan version; publishing never changes existing subscribers.",
      actions: html`${button({ label: "Compare plans", icon: "table", href: "#/plans/compare" })}${button({ label: "Create plan", icon: "plus", variant: "primary", href: "#/plans/new", permission: "plans.manage" })}`,
    })}
      ${metricStrip([
        { label: "Plans on sale", value: number(rows.filter((r) => r.status === "active").length) },
        { label: "Unpublished drafts", value: number(rows.filter((r) => r.draft).length), hint: "Not visible to customers" },
        { label: "Current subscriptions", value: number(rows.reduce((t, r) => t + r.subscribers, 0)) },
        { label: "On an older version", value: number(store.state.subscriptions.filter((s) => !["canceled", "expired"].includes(s.status) && s.planVersion < currentVersion(plan(s.planId)).version).length), hint: "Grandfathered" },
      ])}
      ${table.html}`,
    mount: table.mount,
  };
}

export function comparePage({ query }) {
  const drafts = query.get("drafts") === "1";
  const columns = store.state.plans.filter((p) => p.status === "active" || (drafts && p.status === "draft")).map((p) => ({ plan: p, version: drafts && draftVersion(p) ? draftVersion(p) : currentVersion(p) }));
  const tick = (on) => (on ? html`<span class="tick">${icon("check")}<span class="sr-only">Included</span></span>` : html`<span class="muted" aria-label="Not included">—</span>`);
  const section = (title) => html`<tr class="matrix-section"><th scope="rowgroup" colspan="${columns.length + 1}">${title}</th></tr>`;
  const line = (label, render) => {
    const values = columns.map((c) => render(c.version));
    return html`<tr><th scope="row">${label}</th>${values.map((v) => html`<td>${v}</td>`)}</tr>`;
  };

  return {
    title: "Compare plans",
    crumbs: [["Plans & Packages", "#/plans"], ["Compare"]],
    html: html`${pageHeader({
      title: "Compare plans",
      description: drafts ? "Draft versions replace the published ones where a draft exists." : "Current published versions, side by side.",
      actions: html`<div class="segmented" role="group" aria-label="Versions shown"><a href="#/plans/compare" ${drafts ? "" : raw('aria-current="page"')}>Published</a><a href="#/plans/compare?drafts=1" ${drafts ? raw('aria-current="page"') : ""}>With drafts</a></div>`,
    })}
      ${panel({ flush: true, body: html`<div class="table-wrap" tabindex="0" role="region" aria-label="Plan comparison"><table class="table matrix">
        <thead><tr><th scope="col">Plan</th>${columns.map((c) => html`<th scope="col"><a href="#/plans/${c.plan.id}">${c.plan.name}</a><span class="matrix-sub">v${c.version.version}${c.version.status === "draft" ? " · draft" : ""}</span></th>`)}</tr></thead>
        <tbody>
          ${section("Pricing")}
          ${line("Monthly", (v) => html`<strong class="num">${money(v.pricing.monthly)}</strong>`)}
          ${line("Annual", (v) => html`<span class="num">${money(v.pricing.annual)}</span>`)}
          ${line("Trial", (v) => `${v.trialDays} days`)}
          ${section("Modules")}
          ${MODULES.map((m) => line(m.name, (v) => tick(v.modules.includes(m.key))))}
          ${section("Usage limits")}
          ${ENTITLEMENTS.filter((e) => e.group === "limits").map((e) => line(e.label, (v) => html`<span class="num">${entitlementText(e, v.entitlements[e.key])}</span>`))}
          ${section("Features")}
          ${ENTITLEMENTS.filter((e) => e.group === "features").map((e) => line(e.label, (v) => (e.type === "boolean" ? tick(v.entitlements[e.key]) : html`<span class="num">${number(v.entitlements[e.key])}</span>`)))}
          ${section("Add-ons offered")}
          ${ADDONS.map((a) => line(html`${a.name}<span class="matrix-sub">${money(a.monthly)} a month</span>`, (v) => tick(v.addons.includes(a.id))))}
        </tbody></table></div>` })}`,
  };
}

export function planDetailPage({ params }) {
  const p = plan(params.id);
  if (!p) return { title: "Plan not found", crumbs: [["Plans & Packages", "#/plans"], ["Not found"]], html: notFoundState("Plan", "#/plans") };
  const tab = params.tab === "versions" || params.tab === "subscribers" ? params.tab : "overview";
  const version = currentVersion(p);
  const draft = draftVersion(p);
  const subscribers = subscribersOf(p.id);

  const overview = () => html`<div class="grid cols-main align-start">
    <div class="stack">
      ${panel({ title: `Version ${version.version}`, description: version.status === "draft" ? "Never published" : `Published ${date(version.publishedAt)}. Read only.`, actions: statusBadge("version", version.status), body: kv([
        ["Monthly price", money(version.pricing.monthly)], ["Annual price", html`${money(version.pricing.annual)} <span class="muted">(${money(version.pricing.annual / 12, { cents: true })} a month)</span>`], ["Trial", `${version.trialDays} days`],
        ["Add-ons", version.addons.map((id) => ADDONS.find((a) => a.id === id).name).join(", ") || "None"], ["Release note", version.note],
      ]) })}
      ${panel({ title: "Module access", body: html`<div class="chips">${version.modules.map((key) => html`<a class="chip" href="#/modules/${key}">${icon(MODULES.find((m) => m.key === key).icon)}${MODULES.find((m) => m.key === key).name}</a>`)}</div>` })}
      ${panel({ title: "Entitlements and limits", flush: true, body: html`<table class="table"><thead><tr><th scope="col">Entitlement</th><th scope="col">Type</th><th scope="col" class="col-num">Value</th></tr></thead><tbody>${ENTITLEMENTS.map((e) => html`<tr><td>${e.label}</td><td class="muted">${{ boolean: "On / off", number: "Number", limit: "Limit", quota: "Monthly quota" }[e.type]}</td><td class="col-num">${entitlementText(e, version.entitlements[e.key])}</td></tr>`)}</tbody></table>` })}
    </div>
    <div class="stack">
      ${panel({ title: "Subscribers by version", flush: true, body: html`<ul class="list">${p.versions.filter((v) => v.status !== "draft").map((v) => html`<li><span class="grow">v${v.version} <span class="muted small">${money(v.pricing.monthly)}/mo</span></span>${statusBadge("version", v.status)}<span class="num">${subscribersOf(p.id, v.version).length}</span></li>`)}</ul>` })}
      ${callout("neutral", "lock", html`<span class="small">Published versions are immutable. Editing creates a new draft; existing subscriptions keep their version until someone changes their plan.</span>`)}
    </div>
  </div>`;

  const versions = () => panel({ flush: true, body: html`<div class="table-wrap" tabindex="0" role="region" aria-label="Versions"><table class="table stack-table"><thead><tr><th scope="col">Version</th><th scope="col">State</th><th scope="col">Published</th><th scope="col">By</th><th scope="col">Note</th><th scope="col" class="col-num">Subscribers</th><th scope="col" class="col-actions"><span class="sr-only">Actions</span></th></tr></thead><tbody>${[...p.versions].reverse().map((v) => html`<tr><td class="cell-primary strong">v${v.version}</td><td data-label="State">${statusBadge("version", v.status)}</td><td data-label="Published" class="nowrap">${date(v.publishedAt)}</td><td data-label="By">${v.publishedBy ? admin(v.publishedBy)?.name : "—"}</td><td data-label="Note">${v.note}</td><td data-label="Subscribers" class="col-num">${subscribersOf(p.id, v.version).length}</td><td class="col-actions">${button({ label: "Changes", size: "sm", action: "changes", arg: v.version })}</td></tr>`)}</tbody></table></div>` });

  const list = () => panel({ flush: true, body: subscribers.length
    ? html`<ul class="list">${subscribers.map((s) => html`<li><a class="row-link" href="#/subscriptions/${s.id}"><span class="grow"><span class="medium">${business(s.businessId).name}</span><span class="xsmall muted block">v${s.planVersion} · ${s.interval}</span></span><span class="num">${money(mrrOf(s))}/mo</span>${statusBadge("subscription", s.status)}</a></li>`)}</ul>`
    : emptyState({ icon: "repeat", title: "No subscribers", text: "Nobody is on this plan." }) });

  const draftIssues = draft ? validateVersion(draft) : null;

  return {
    title: `${p.name} plan`,
    crumbs: [["Plans & Packages", "#/plans"], [p.name, `#/plans/${p.id}`], ...(tab === "overview" ? [] : [[tab === "versions" ? "Version history" : "Subscribers"]])],
    html: html`${pageHeader({
      title: p.name, badges: statusBadge("plan", p.status), description: p.description,
      actions: html`${p.status === "active" ? button({ label: "Archive", icon: "archive", variant: "danger-soft", action: "archive", permission: "plans.publish" }) : ""}
        ${p.status === "archived" ? "" : button({ label: editLabel(p), icon: "pencil", variant: draft ? "" : "primary", href: `#/plans/${p.id}/edit`, permission: "plans.manage" })}
        ${draft ? button({ label: `Publish v${draft.version}`, icon: "rocket", variant: "primary", action: "publish", permission: "plans.publish" }) : ""}`,
    })}
      ${draft ? callout(draftIssues.errors.length ? "danger" : "warning", "pencil", html`<strong>Draft v${draft.version} is not published.</strong> <span class="secondary">${draft.note}. ${plural(draftIssues.errors.length, "error")}, ${plural(draftIssues.warnings.length, "warning")}.</span>`, html`${button({ label: "Changes", size: "sm", action: "changes", arg: draft.version })}${button({ label: "Discard", size: "sm", variant: "danger-soft", action: "discard", permission: "plans.manage" })}`) : ""}
      ${linkTabs([{ id: "overview", label: "Overview", href: `#/plans/${p.id}` }, { id: "versions", label: "Version history", href: `#/plans/${p.id}/versions`, count: p.versions.length }, { id: "subscribers", label: "Subscribers", href: `#/plans/${p.id}/subscribers`, count: subscribers.length }], tab, "Plan sections")}
      ${tab === "overview" ? overview() : tab === "versions" ? versions() : list()}`,
    actions: {
      publish: () => publishDraft(p.id),
      discard: () => discardDraft(p.id),
      archive: () => archivePlan(p.id),
      changes: (number_) => {
        const v = p.versions.find((x) => String(x.version) === number_);
        const before = p.versions.filter((x) => x.version < v.version && x.status !== "draft").at(-1);
        const changes = diffVersions(before, v);
        openDrawer({
          title: `${p.name} v${v.version}`,
          subtitle: before ? `Compared with v${before.version}` : "First version",
          body: changes.length ? html`<ul class="stack-sm small">${changes.map((c) => html`<li class="change-line">${c}</li>`)}</ul>` : emptyState({ title: "No differences" }),
        });
      },
    },
  };
}
