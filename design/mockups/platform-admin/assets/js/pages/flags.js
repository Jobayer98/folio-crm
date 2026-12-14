/** Feature flags: staged release, never a substitute for a plan entitlement or a permission. */
import { input, select, textarea, radioCards } from "../components/forms.js";
import { confirmAction, openModal, perform, toast } from "../components/overlays.js";
import { dataTable } from "../components/table.js";
import { badge, button, callout, emptyState, icon, identity, notFoundState, pageHeader, panel, timeline } from "../components/ui.js";
import { MODULES } from "../data/catalog.js";
import { business, flagAudience, flagEnabledFor, moduleByKey } from "../selectors.js";
import { store } from "../store.js";
import { dateTime, nowIso, number, plural, relative } from "../utils/format.js";
import { html, raw, setHtml } from "../utils/html.js";

const ENVIRONMENTS = [["production", "Production"], ["staging", "Staging"]];
let environment = "production";

const activeBusinesses = () => store.state.businesses.filter((b) => b.status === "active").length;

function change(id, mutate, description, reason) {
  store.update((state) => {
    const flag = state.flags.find((f) => f.id === id);
    const before = { global: flag.globalEnabled, ...structuredClone(flag.environments), targets: flag.targets.length };
    mutate(flag);
    flag.history.unshift({ at: nowIso(), actor: store.admin().name, change: description });
    flag.updatedAt = nowIso();
    store.audit({ action: "feature_flag.updated", resourceType: "feature_flag", resourceId: id, reason: reason ?? description, before, after: { global: flag.globalEnabled, ...structuredClone(flag.environments), targets: flag.targets.length }, metadata: { key: flag.key } });
  });
}

/** How many active businesses would see the flag if `mutate` were applied. */
function audienceAfter(flag, env, mutate) {
  const copy = structuredClone(flag);
  mutate(copy);
  return flagAudience(copy, env).length;
}

function toggle(id, env) {
  const flag = store.state.flags.find((f) => f.id === id);
  const enabling = !flag.environments[env].enabled;
  const before = flagAudience(flag, env).length;
  const after = audienceAfter(flag, env, (f) => {
    f.environments[env].enabled = enabling;
  });
  const label = env === "production" ? "production" : "staging";
  confirmAction({
    title: `${enabling ? "Enable" : "Disable"} ${flag.name} in ${label}?`,
    confirmLabel: enabling ? "Enable" : "Disable",
    danger: !enabling,
    impact: [
      env === "production" ? `Businesses that see it: ${before} → ${after} of ${activeBusinesses()} active.` : "Affects the staging environment only; no customer sees it.",
      enabling ? `Rollout stays at ${flag.environments[env].rollout}% plus targeted businesses.` : "It disappears on their next page load. Data created with it is kept.",
      ...(flag.globalEnabled ? [] : ["The global switch is off, so nobody sees it until that is turned on."]),
    ],
    reason: { placeholder: "Why this changes now" },
    onConfirm: ({ note }) => {
      change(id, (f) => {
        f.environments[env].enabled = enabling;
      }, `${enabling ? "Enabled" : "Disabled"} in ${label}`, note);
      toast(`${flag.name} ${enabling ? "enabled" : "disabled"} in ${label}`);
    },
  });
}

function toggleGlobal(id) {
  const flag = store.state.flags.find((f) => f.id === id);
  const enabling = !flag.globalEnabled;
  const after = audienceAfter(flag, "production", (f) => {
    f.globalEnabled = enabling;
  });
  confirmAction({
    title: `${enabling ? "Allow" : "Switch off"} ${flag.name} everywhere?`,
    confirmLabel: enabling ? "Turn on" : "Turn off everywhere",
    danger: !enabling,
    impact: enabling
      ? [`Environment rules apply again: ${after} businesses would see it in production.`]
      : [`This is the kill switch: ${flagAudience(flag, "production").length} businesses lose it now, in every environment.`, "Targeting and rollout settings are kept."],
    reason: { placeholder: "Why" },
    onConfirm: ({ note }) => {
      change(id, (f) => {
        f.globalEnabled = enabling;
      }, enabling ? "Global switch on" : "Turned off everywhere", note);
      toast(enabling ? "Flag allowed again" : "Flag switched off everywhere");
    },
  });
}

function createFlag() {
  openModal({
    title: "Create feature flag",
    description: "New flags start off in every environment.",
    submitLabel: "Create flag",
    body: html`${input({ name: "name", label: "Name", required: true, attrs: 'maxlength="60"' })}
      ${input({ name: "key", label: "Key", required: true, hint: "Lower case letters, digits and underscores. Cannot change later.", attrs: 'maxlength="40" pattern="[a-z][a-z0-9_]{2,}" data-pattern-message="Use lower case letters, digits and underscores, starting with a letter."' })}
      ${select({ name: "module", label: "Module", required: true, placeholder: "Choose a module", options: MODULES.map((m) => [m.key, m.name]) })}
      ${textarea({ name: "description", label: "What it releases", required: true, rows: 2, attrs: 'maxlength="160"' })}`,
    rules: (v) => (store.state.flags.some((f) => f.key === v.key) ? { key: "A flag with this key already exists." } : {}),
    onSubmit: (v) => {
      const id = `flag_${v.key}`;
      store.update((state) => {
        state.flags.unshift({ id, key: v.key, name: v.name, module: v.module, description: v.description, globalEnabled: true, environments: { production: { enabled: false, rollout: 0 }, staging: { enabled: false, rollout: 100 } }, targets: [], history: [{ at: nowIso(), actor: store.admin().name, change: "Flag created" }], updatedAt: nowIso(), owner: store.admin().name });
        store.audit({ action: "feature_flag.created", resourceType: "feature_flag", resourceId: id, metadata: { key: v.key } });
      });
      toast("Flag created", { detail: "It is off everywhere." });
      location.hash = `#/flags/${id}`;
    },
  });
}

const stateBadge = (flag, env) => {
  if (!flag.globalEnabled) return badge("Killed", "danger", "power-off");
  const config = flag.environments[env];
  return config.enabled ? badge(`On · ${config.rollout}%`, "success", "check") : badge("Off", "neutral", "minus");
};

export function flagsPage() {
  const table = dataTable({
    id: "flags",
    label: "Feature flags",
    rows: store.state.flags,
    defaultSort: { key: "updated", dir: "desc" },
    search: { placeholder: "Search flags or keys", text: (r) => `${r.name} ${r.key} ${r.description}` },
    filters: [
      { key: "module", label: "Module", options: MODULES.filter((m) => store.state.flags.some((f) => f.module === m.key)).map((m) => [m.key, m.name]), value: (r) => r.module },
      { key: "production", label: "Production", options: [["on", "On"], ["off", "Off"]], value: (r) => (r.globalEnabled && r.environments.production.enabled ? "on" : "off") },
    ],
    rowHref: (r) => `#/flags/${r.id}`,
    rowName: (r) => r.name,
    columns: [
      { key: "name", label: "Flag", hideable: false, sort: (r) => r.name, render: (r) => identity(r.name, html`<span class="mono">${r.key}</span>`, { href: `#/flags/${r.id}`, noAvatar: true }) },
      { key: "module", label: "Module", sort: (r) => r.module, render: (r) => moduleByKey(r.module).name },
      { key: "production", label: "Production", render: (r) => stateBadge(r, "production") },
      { key: "staging", label: "Staging", render: (r) => stateBadge(r, "staging") },
      { key: "audience", label: "Businesses", num: true, sort: (r) => flagAudience(r).length, render: (r) => flagAudience(r).length },
      { key: "targets", label: "Targets", num: true, sort: (r) => r.targets.length, render: (r) => r.targets.length },
      { key: "updated", label: "Updated", sort: (r) => r.updatedAt, render: (r) => html`<span class="nowrap">${relative(r.updatedAt)}</span>` },
    ],
    rowActions: (r) => [
      { label: "Open flag", icon: "arrow-right", href: `#/flags/${r.id}` },
      { label: r.environments.production.enabled ? "Disable in production" : "Enable in production", icon: "power", permission: "features.manage", danger: r.environments.production.enabled, onSelect: () => toggle(r.id, "production") },
    ],
  });
  return {
    title: "Feature Flags",
    crumbs: [["Feature Flags"]],
    html: html`${pageHeader({ title: "Feature Flags", description: "Release features gradually. A flag never grants anything a plan or role does not allow.", actions: button({ label: "Create flag", icon: "plus", variant: "primary", action: "create", permission: "features.manage" }) })}${table.html}`,
    mount: table.mount,
    actions: { create: createFlag },
  };
}

export function flagDetailPage({ params }) {
  const flag = store.state.flags.find((f) => f.id === params.id);
  if (!flag) return { title: "Flag not found", crumbs: [["Feature Flags", "#/flags"], ["Not found"]], html: notFoundState("Flag", "#/flags") };
  const config = flag.environments[environment];
  const audience = flagAudience(flag, environment);
  const canManage = store.can("features.manage");
  const locked = canManage ? raw("") : raw("disabled");
  const untargeted = [...store.state.businesses].filter((b) => !flag.targets.some((t) => t.businessId === b.id)).sort((a, b) => a.name.localeCompare(b.name));

  return {
    title: flag.name,
    crumbs: [["Feature Flags", "#/flags"], [flag.name]],
    html: html`${pageHeader({ title: flag.name, description: flag.description, meta: html`<span class="mono">${flag.key}</span><a href="#/modules/${flag.module}">${icon(moduleByKey(flag.module).icon)}${moduleByKey(flag.module).name}</a><span>${icon("user")}${flag.owner}</span>`,
      actions: button({ label: flag.globalEnabled ? "Turn off everywhere" : "Turn global switch on", icon: "power", variant: flag.globalEnabled ? "danger-soft" : "primary", action: "global", permission: "features.manage" }) })}
      ${flag.globalEnabled ? "" : callout("danger", "power-off", html`<strong>Switched off everywhere.</strong> <span class="secondary">Environment and targeting settings below are kept but have no effect.</span>`)}
      <div class="segmented" role="group" aria-label="Environment">${ENVIRONMENTS.map(([id, label]) => html`<button type="button" data-action="env" data-arg="${id}" aria-pressed="${environment === id}">${label}</button>`)}</div>
      <div class="grid cols-main align-start">
        <div class="stack">
          ${panel({ title: `Rollout in ${environment}`, actions: stateBadge(flag, environment), body: html`<div class="stack">
              <div class="row between"><div><div class="medium small">Enabled in ${environment}</div><div class="xsmall muted">Off hides it from everyone here, targets included.</div></div>
                <span class="switch"><input type="checkbox" role="switch" data-toggle aria-label="Enabled in ${environment}" ${config.enabled ? raw("checked") : ""} ${locked}><span></span></span></div>
              <div class="field"><label for="rollout">Percentage of businesses</label>
                <div class="row"><input class="range grow" type="range" id="rollout" min="0" max="100" step="5" value="${config.rollout}" ${locked}><output class="num strong rollout-value" for="rollout">${config.rollout}%</output></div>
                <span class="hint" data-impact aria-live="polite">${audience.length} of ${activeBusinesses()} active businesses see it now.</span></div></div>`,
            footer: html`<span class="lead">A business keeps its place as the percentage grows.</span>${button({ label: "Save rollout", variant: "primary", disabled: true, attrs: 'data-save' })}` })}
          ${panel({ title: "Targeted businesses", description: "Targets override the percentage", actions: button({ label: "Add business", size: "sm", icon: "plus", action: "add-target", permission: "features.manage" }), flush: true, body: flag.targets.length
            ? html`<ul class="list">${flag.targets.map((t) => html`<li>${identity(business(t.businessId).name, business(t.businessId).id, { href: `#/businesses/${t.businessId}`, square: true, size: "sm" })}<span class="grow"></span>${t.mode === "include" ? badge("Always on", "success", "check") : badge("Always off", "neutral", "ban")}${button({ icon: "x", size: "sm", variant: "ghost", action: "remove-target", arg: t.businessId, ariaLabel: `Remove ${business(t.businessId).name}`, tip: "Remove target", permission: "features.manage" })}</li>`)}</ul>`
            : emptyState({ icon: "building-2", title: "No targets", text: "Everyone follows the percentage." }) })}
        </div>
        <div class="stack">
          ${panel({ title: "How it is decided", body: html`<ol class="steps small"><li>Global switch off: <strong>off</strong>.</li><li>Environment disabled: <strong>off</strong>.</li><li>Business targeted: the target wins.</li><li>Otherwise the percentage.</li></ol><p class="small muted mt-3">The plan and the member’s role are still checked afterwards.</p>` })}
          ${panel({ title: "Change history", body: timeline(flag.history.slice(0, 8).map((h) => ({ icon: "flag", title: h.change, meta: `${h.actor} · ${dateTime(h.at)}` }))) })}
        </div>
      </div>`,
    mount: (root) => {
      const slider = root.querySelector("#rollout");
      const saveButton = root.querySelector("[data-save]");
      slider?.addEventListener("input", () => {
        const value = Number(slider.value);
        root.querySelector(".rollout-value").textContent = `${value}%`;
        const after = audienceAfter(flag, environment, (f) => {
          f.environments[environment].rollout = value;
        });
        setHtml(root.querySelector("[data-impact]"), value === config.rollout ? `${audience.length} of ${activeBusinesses()} active businesses see it now.` : html`<strong>${after} of ${activeBusinesses()}</strong> would see it (now ${audience.length}).`);
        if (value === config.rollout) saveButton.setAttribute("aria-disabled", "true");
        else {
          saveButton.removeAttribute("aria-disabled");
          saveButton.dataset.action = "rollout";
        }
      });
      root.querySelector("[data-toggle]")?.addEventListener("change", (event) => {
        // The switch moves only after the change is confirmed.
        event.target.checked = config.enabled;
        toggle(flag.id, environment);
      });
    },
    actions: {
      env: (value) => {
        environment = value;
        store.emit();
      },
      global: () => toggleGlobal(flag.id),
      rollout: () => {
        const value = Number(document.querySelector("#rollout").value);
        const after = audienceAfter(flag, environment, (f) => {
          f.environments[environment].rollout = value;
        });
        confirmAction({
          title: `Set ${environment} rollout to ${value}%?`,
          confirmLabel: "Change rollout",
          tone: "warning",
          impact: [`Businesses that see it: ${audience.length} → ${after}.`, value < config.rollout ? "Those who drop out lose the feature on their next page load." : "Businesses that already have it keep it."],
          reason: { placeholder: "Why this changes now" },
          onConfirm: ({ note }) => {
            change(flag.id, (f) => {
              f.environments[environment].rollout = value;
            }, `${environment === "production" ? "Production" : "Staging"} rollout ${config.rollout}% → ${value}%`, note);
            toast("Rollout updated", { detail: `${after} businesses see it.` });
          },
        });
      },
      "add-target": () => openModal({
        title: "Target a business",
        submitLabel: "Add target",
        body: html`${select({ name: "businessId", label: "Business", required: true, placeholder: "Choose a business", options: untargeted.map((b) => [b.id, `${b.name}${flagEnabledFor(flag, b.id, environment) ? " (sees it now)" : ""}`]) })}
          ${radioCards({ name: "mode", legend: "Rule", required: true, value: "include", options: [["include", "Always on", "Sees it whatever the percentage"], ["exclude", "Always off", "Never sees it"]] })}`,
        onSubmit: ({ businessId, mode }) => {
          change(flag.id, (f) => {
            f.targets.push({ businessId, mode });
          }, `${mode === "include" ? "Added" : "Excluded"} ${business(businessId).name}`);
          toast("Target added", { detail: business(businessId).name });
        },
      }),
      "remove-target": (id) => perform(() => change(flag.id, (f) => {
        f.targets = f.targets.filter((t) => t.businessId !== id);
      }, `Removed the target for ${business(id).name}`), "Target removed", `${business(id).name} follows the percentage again.`),
    },
  };
}
