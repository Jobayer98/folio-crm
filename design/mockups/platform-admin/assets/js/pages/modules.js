/** Module registry. Availability here is separate from flags, entitlements and permissions. */
import { radioCards } from "../components/forms.js";
import { confirmAction, toast } from "../components/overlays.js";
import { dataTable } from "../components/table.js";
import { badge, button, emptyState, icon, identity, kv, metricStrip, notFoundState, pageHeader, panel, statusBadge, statusLabel, statusOptions } from "../components/ui.js";
import { AVAILABILITY, ENTITLEMENTS, MODULES } from "../data/catalog.js";
import { currentVersion, moduleAvailability, moduleByKey } from "../selectors.js";
import { store } from "../store.js";
import { number } from "../utils/format.js";
import { html } from "../utils/html.js";
import { accessChain } from "./shared/access-chain.js";
import { entitlementText } from "./shared/plan-model.js";

const plansWith = (key) => store.state.plans.filter((p) => p.status === "active" && currentVersion(p).modules.includes(key));
const flagsOf = (key) => store.state.flags.filter((f) => f.module === key);
const featuresOf = (key) => ENTITLEMENTS.filter((e) => e.module === key);
const businessesWith = (key) => store.state.subscriptions.filter((s) => !["canceled", "expired", "paused"].includes(s.status) && store.state.plans.find((p) => p.id === s.planId).versions.find((v) => v.version === s.planVersion).modules.includes(key)).length;

function setAvailability(key) {
  const module = moduleByKey(key);
  const current = moduleAvailability(key);
  confirmAction({
    title: `Change availability of ${module.name}`,
    confirmLabel: "Change availability",
    tone: "warning",
    impact: [`${businessesWith(key)} businesses have it on their plan.`, "“Planned” hides it from them and blocks selling it in new plan versions.", "Plan versions and feature flags are not edited."],
    extra: radioCards({ name: "availability", legend: "Availability", required: true, value: current, options: Object.entries(AVAILABILITY) }),
    reason: { placeholder: "Why the availability changes" },
    rules: (v) => (v.availability === current ? { availability: "Choose a different availability." } : {}),
    onConfirm: ({ availability, note }) => {
      store.update((state) => {
        state.moduleAvailability[key] = availability;
        store.audit({ action: "module.availability_changed", resourceType: "module", resourceId: key, reason: note, before: { availability: current }, after: { availability } });
      });
      toast(`${module.name}: ${statusLabel("availability", availability).toLowerCase()}`);
    },
  });
}

export function modulesPage() {
  const rows = MODULES.map((m) => ({ ...m, id: m.key, state: moduleAvailability(m.key), plans: plansWith(m.key), features: featuresOf(m.key), flags: flagsOf(m.key) }));
  const table = dataTable({
    id: "modules",
    label: "Modules",
    rows,
    pageSize: 25,
    search: { placeholder: "Search modules or keys", text: (r) => `${r.name} ${r.key} ${r.description}` },
    filters: [{ key: "state", label: "Availability", options: statusOptions("availability"), value: (r) => r.state }],
    rowHref: (r) => `#/modules/${r.key}`,
    rowName: (r) => r.name,
    columns: [
      { key: "name", label: "Module", hideable: false, sort: (r) => r.name, render: (r) => html`<span class="cell-main"><span class="module-icon">${icon(r.icon)}</span><span class="t"><a class="title" href="#/modules/${r.key}">${r.name}</a><span title="${r.description}" class="max-300">${r.description}</span></span></span>` },
      { key: "key", label: "Key", sort: (r) => r.key, render: (r) => html`<span class="mono">${r.key}</span>` },
      { key: "state", label: "Availability", sort: (r) => r.state, render: (r) => statusBadge("availability", r.state) },
      { key: "deps", label: "Depends on", render: (r) => (r.deps.length ? r.deps.map((d) => moduleByKey(d).name).join(", ") : html`<span class="muted">—</span>`) },
      { key: "features", label: "Features", num: true, sort: (r) => r.features.length, render: (r) => r.features.length },
      { key: "plans", label: "In plans", sort: (r) => r.plans.length, render: (r) => (r.plans.length ? html`<span class="nowrap">${r.plans.length === store.state.plans.filter((p) => p.status === "active").length ? "All plans" : r.plans.map((p) => p.name).join(", ")}</span>` : html`<span class="muted">None</span>`) },
      { key: "flags", label: "Flags", num: true, sort: (r) => r.flags.length, render: (r) => r.flags.length },
    ],
    rowActions: (r) => [{ label: "View module", icon: "arrow-right", href: `#/modules/${r.key}` }, { label: "Change availability", icon: "sliders-horizontal", permission: "features.manage", onSelect: () => setAvailability(r.key) }],
  });

  return {
    title: "Modules & Features",
    crumbs: [["Modules & Features"]],
    html: html`${pageHeader({ title: "Modules & Features", description: "The product’s building blocks. Changing availability does not change anyone’s plan or role." })}
      ${panel({ body: accessChain() })}
      ${metricStrip(Object.entries(AVAILABILITY).map(([key, label]) => ({ label, value: number(rows.filter((r) => r.state === key).length), hint: "modules" })))}
      ${table.html}`,
    mount: table.mount,
  };
}

export function moduleDetailPage({ params }) {
  const module = moduleByKey(params.key);
  if (!module) return { title: "Module not found", crumbs: [["Modules & Features", "#/modules"], ["Not found"]], html: notFoundState("Module", "#/modules") };
  const state = moduleAvailability(module.key);
  const plans = plansWith(module.key);
  const flags = flagsOf(module.key);
  const features = featuresOf(module.key);
  const dependents = MODULES.filter((m) => m.deps.includes(module.key));
  const chip = (m) => html`<a class="chip" href="#/modules/${m.key}">${icon(m.icon)}${m.name}</a>`;

  return {
    title: `${module.name} module`,
    crumbs: [["Modules & Features", "#/modules"], [module.name]],
    html: html`${pageHeader({ leading: html`<span class="module-icon lg">${icon(module.icon)}</span>`, title: module.name, badges: statusBadge("availability", state), description: module.description, actions: button({ label: "Change availability", icon: "sliders-horizontal", action: "availability", permission: "features.manage" }) })}
      ${panel({ body: accessChain([`${statusLabel("availability", state)}.`, flags.length ? `${flags.length} flag${flags.length === 1 ? "" : "s"} control parts of it.` : "No flag: nothing is held back.", plans.length ? `Included in ${plans.map((p) => p.name).join(", ")}.` : "Not included in any plan on sale."]) })}
      <div class="grid cols-main align-start">
        <div class="stack">
          ${panel({ title: "Features and limits", flush: true, body: features.length ? html`<div class="table-wrap" tabindex="0" role="region" aria-label="Features by plan"><table class="table"><thead><tr><th scope="col">Feature</th>${plans.map((p) => html`<th scope="col">${p.name}</th>`)}</tr></thead><tbody>${features.map((f) => html`<tr><td>${f.label}</td>${plans.map((p) => html`<td>${entitlementText(f, currentVersion(p).entitlements[f.key])}</td>`)}</tr>`)}</tbody></table></div>` : emptyState({ icon: "package", title: "No separate features", text: "Plans include this module as a whole." }) })}
          ${panel({ title: "Feature flags", flush: true, body: flags.length ? html`<ul class="list">${flags.map((f) => html`<li><a class="row-link" href="#/flags/${f.id}"><span class="grow"><span class="medium">${f.name}</span><span class="xsmall muted block mono">${f.key}</span></span>${f.globalEnabled && f.environments.production.enabled ? badge(`On · ${f.environments.production.rollout}%`, "success") : badge("Off in production", "neutral")}</a></li>`)}</ul>` : emptyState({ icon: "flag", title: "No flags" }) })}
        </div>
        <div class="stack">
          ${panel({ title: "Details", body: kv([["Key", html`<span class="mono">${module.key}</span>`], ["Depends on", module.deps.length ? html`<div class="chips">${module.deps.map((d) => chip(moduleByKey(d)))}</div>` : "Nothing"], ["Needed by", dependents.length ? html`<div class="chips">${dependents.map(chip)}</div>` : "Nothing"], ["Businesses entitled", number(businessesWith(module.key))], ["In today’s CRM", module.mvp ? "Yes" : "Not yet built"]]) })}
          ${panel({ title: "CRM permissions", description: "Granted to workspace roles by the product", body: html`<div class="chips">${module.permissions.map((p) => html`<span class="chip mono">${p}</span>`)}</div>` })}
        </div>
      </div>`,
    actions: { availability: () => setAvailability(module.key) },
  };
}
