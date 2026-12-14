/**
 * Plan editor. It always writes a draft: a published version is never modified. Dependency
 * errors and warnings update while the person types.
 */
import { checkbox, input, textarea, switchControl, validateForm } from "../components/forms.js";
import { toast } from "../components/overlays.js";
import { badge, button, callout, icon, notFoundState, pageHeader, statusBadge } from "../components/ui.js";
import { ADDONS, ENTITLEMENTS, MODULES } from "../data/catalog.js";
import { draftVersion, moduleAvailability, moduleByKey, plan, subscribersOf } from "../selectors.js";
import { newId, store } from "../store.js";
import { date, money, nowIso, plural } from "../utils/format.js";
import { html, raw, setHtml } from "../utils/html.js";
import { discardDraft, publishDraft, validateVersion } from "./shared/plan-model.js";

const BLANK = {
  version: 1, status: "draft", pricing: { monthly: "", annual: "" }, trialDays: 14, modules: ["contacts"], addons: [], note: "",
  entitlements: Object.fromEntries(ENTITLEMENTS.map((e) => [e.key, e.type === "boolean" ? false : e.key === "members" ? 5 : e.key === "workspaces" ? 1 : e.key === "audit_retention_days" ? 90 : 0])),
};

const SECTIONS = [["general", "General"], ["pricing", "Pricing"], ["trial", "Trial"], ["modules", "Module access"], ["features", "Feature entitlements"], ["limits", "Usage limits"], ["addons", "Add-ons"], ["history", "Version history"]];

const section = (id, title, description, body) => html`<section class="panel editor-section" id="sec-${id}" tabindex="-1" aria-labelledby="h-${id}">
  <header class="panel-head"><div><h2 id="h-${id}">${title}</h2>${description ? html`<p>${description}</p>` : ""}</div></header>
  <div class="panel-body">${body}</div></section>`;

function limitField(def, value) {
  const unlimited = value === "unlimited";
  const id = `lim-${def.key}`;
  return html`<div class="field"><label for="${id}">${def.label}${def.type === "quota" ? html` <span class="hint">per month</span>` : ""}<span class="req" aria-hidden="true">*</span></label>
    <div class="row"><input class="input" id="${id}" name="${def.key}" type="number" min="0" step="1" value="${unlimited ? "" : value}" ${unlimited ? raw("disabled") : "required"}>
    <label class="check nowrap"><input type="checkbox" name="${def.key}__unlimited" data-unlimited="${def.key}" ${unlimited ? raw("checked") : ""}><span>Unlimited</span></label></div></div>`;
}

export function planEditorPage({ params }) {
  const isNew = !params.id;
  const p = isNew ? null : plan(params.id);
  if (!isNew && !p) return { title: "Plan not found", crumbs: [["Plans & Packages", "#/plans"], ["Not found"]], html: notFoundState("Plan", "#/plans") };
  if (p?.status === "archived") return { title: `${p.name} is archived`, crumbs: [["Plans & Packages", "#/plans"], [p.name, `#/plans/${p.id}`], ["Edit"]], html: callout("warning", "archive", html`<strong>Archived plans cannot be edited.</strong> <a href="#/plans/${p.id}">Back to ${p.name}</a>`) };

  const draft = p ? draftVersion(p) : null;
  const published = p ? p.versions.find((v) => v.status === "published") : null;
  const source = draft ?? published ?? BLANK;
  const nextNumber = draft?.version ?? (p ? Math.max(...p.versions.map((v) => v.version)) + 1 : 1);
  const e = source.entitlements;
  const title = isNew ? "Create plan" : draft ? `Edit ${p.name} v${draft.version} draft` : `New ${p.name} draft v${nextNumber}`;

  const collect = (form) => {
    const f = form.elements;
    const values = {};
    for (const def of ENTITLEMENTS) {
      if (def.type === "boolean") values[def.key] = f[def.key].checked;
      else if (f[`${def.key}__unlimited`]?.checked) values[def.key] = "unlimited";
      else values[def.key] = Number(f[def.key].value || 0);
    }
    return {
      pricing: { monthly: Number(f.monthly.value || 0), annual: Number(f.annual.value || 0) },
      trialDays: Number(f.trialDays.value || 0),
      modules: MODULES.filter((m) => form.querySelector(`[name="module"][value="${m.key}"]`).checked).map((m) => m.key),
      addons: ADDONS.filter((a) => form.querySelector(`[name="addon"][value="${a.id}"]`).checked).map((a) => a.id),
      entitlements: values,
      note: f.note.value.trim(),
    };
  };

  const checks = (version) => {
    const { errors, warnings } = validateVersion(version);
    return html`<div class="row between"><h2 class="small">Checks</h2>${errors.length ? badge(plural(errors.length, "error"), "danger", "x") : badge("No errors", "success", "check")}</div>
      ${errors.length ? html`<ul class="check-list" data-tone="danger">${errors.map((m) => html`<li>${icon("circle-x")}<span>${m}</span></li>`)}</ul>` : ""}
      ${warnings.length ? html`<ul class="check-list" data-tone="warning">${warnings.map((m) => html`<li>${icon("triangle-alert")}<span>${m}</span></li>`)}</ul>` : ""}
      ${!errors.length && !warnings.length ? html`<p class="small muted">Dependencies are satisfied and prices are consistent.</p>` : ""}`;
  };

  /** Saves the form as this plan's draft and returns the plan id, or null if it is invalid. */
  const save = (form) => {
    const values = validateForm(form, (v) => (store.state.plans.some((x) => x.id !== p?.id && x.name.toLowerCase() === v.name.toLowerCase()) ? { name: "Another plan already uses this name." } : {}));
    if (!values) {
      toast("Check the highlighted fields", { tone: "danger" });
      return null;
    }
    if (store.prefs.fail) {
      toast("The draft was not saved", { tone: "danger", detail: "Your entries are still here. Try again." });
      return null;
    }
    const version = { ...collect(form), version: nextNumber, status: "draft", publishedAt: null, publishedBy: null };
    const planId = p?.id ?? newId("plan");
    store.update((state) => {
      let record = state.plans.find((x) => x.id === planId);
      if (!record) {
        record = { id: planId, status: "draft", createdAt: nowIso(), versions: [] };
        state.plans.push(record);
      }
      record.name = values.name;
      record.description = values.description;
      const at = record.versions.findIndex((v) => v.status === "draft");
      if (at >= 0) record.versions[at] = version;
      else record.versions.push(version);
      store.audit({ action: draft ? "plan.draft_updated" : "plan.draft_created", resourceType: "plan", resourceId: planId, after: { version: version.version, monthly: version.pricing.monthly } });
    });
    return planId;
  };

  const body = html`
    ${pageHeader({ title, badges: statusBadge("version", "draft"), description: "Changes are saved as a draft. Customers see nothing until it is published." })}
    ${published && !draft ? callout("info", "lock", html`<strong>v${published.version} is published and cannot change.</strong> <span class="secondary">Saving creates draft v${nextNumber}. ${plural(subscribersOf(p.id).length, "subscription")} stay on their current version.</span>`) : ""}
    <div class="editor">
      <nav class="subnav editor-nav" aria-label="Editor sections">${SECTIONS.map(([id, label], i) => html`<button type="button" data-jump="${id}" ${i === 0 ? raw('aria-current="true"') : ""}>${label}</button>`)}</nav>
      <form class="stack editor-form" novalidate>
        ${section("general", "General", null, html`<div class="form-grid">
          ${input({ name: "name", label: "Plan name", required: true, value: p?.name ?? "", attrs: 'maxlength="40"' })}
          ${input({ name: "note", label: "Version note", required: true, value: draft?.note ?? "", placeholder: "What changes and why", attrs: 'maxlength="120"' })}
          ${textarea({ name: "description", label: "Description", required: true, value: p?.description ?? "", rows: 2, attrs: 'maxlength="160"', className: "full", hint: "Shown where the plan is chosen." })}
        </div>`)}
        ${section("pricing", "Pricing", "US dollars, before tax.", html`<div class="form-grid">
          ${input({ name: "monthly", label: "Monthly price", type: "number", required: true, value: source.pricing.monthly, prefix: "$", suffix: "/ month", attrs: 'min="0" step="1"' })}
          ${input({ name: "annual", label: "Annual price", type: "number", required: true, value: source.pricing.annual, prefix: "$", suffix: "/ year", attrs: 'min="0" step="1"' })}
        </div>`)}
        ${section("trial", "Trial", "0 means the plan starts paid.", html`<div class="form-grid">${input({ name: "trialDays", label: "Trial length", type: "number", required: true, value: source.trialDays, suffix: "days", attrs: 'min="0" max="90" step="1"' })}</div>`)}
        ${section("modules", "Module access", "A module here entitles the business to it. CRM roles still decide what each member may do.", html`<div class="module-grid">${MODULES.map((m) => {
          const availability = moduleAvailability(m.key);
          return html`<div class="module-pick">${checkbox({ name: "module", value: m.key, checked: source.modules.includes(m.key), label: m.name, sub: m.deps.length ? `Needs ${m.deps.map((d) => moduleByKey(d).name).join(", ")}` : "No dependencies" })}${availability === "ga" ? "" : statusBadge("availability", availability)}</div>`;
        })}</div>`)}
        ${section("features", "Feature entitlements", null, html`<div class="stack">${ENTITLEMENTS.filter((d) => d.group === "features" && d.type === "boolean").map((d) => html`<div class="row between"><div><div class="small medium">${d.label}</div>${d.module ? html`<div class="xsmall muted">Needs ${moduleByKey(d.module).name}</div>` : ""}</div>${switchControl({ name: d.key, label: d.label, checked: e[d.key] })}</div>`)}
          <div class="form-grid">${ENTITLEMENTS.filter((d) => d.type === "number").map((d) => input({ name: d.key, label: d.label, type: "number", required: true, value: e[d.key], attrs: 'min="0" step="1"' }))}</div></div>`)}
        ${section("limits", "Usage limits", "A limit is a ceiling; a quota resets every month. 0 means not included.", html`<div class="form-grid">${ENTITLEMENTS.filter((d) => d.group === "limits").map((d) => limitField(d, e[d.key]))}</div>`)}
        ${section("addons", "Add-ons", "Extras a subscriber on this plan may buy.", html`<div class="stack-sm">${ADDONS.map((a) => checkbox({ name: "addon", value: a.id, checked: source.addons.includes(a.id), label: a.name, sub: `${money(a.monthly)} a month` }))}</div>`)}
        ${section("history", "Version history", null, p ? html`<ul class="list bleed">${[...p.versions].reverse().map((v) => html`<li><span class="grow"><span class="medium">v${v.version}</span> <span class="muted small">${v.note}</span><span class="xsmall muted block">${v.publishedAt ? `Published ${date(v.publishedAt)}` : "Not published"}</span></span><span class="num small">${money(v.pricing.monthly)}/mo</span>${statusBadge("version", v.status)}</li>`)}</ul>` : html`<p class="small muted">History starts when the first draft is saved.</p>`)}
      </form>
      <aside class="panel editor-checks"><div class="panel-body stack-sm" data-checks aria-live="polite">${checks(source)}</div></aside>
    </div>
    <div class="save-bar">
      <span class="small muted grow" data-dirty>${draft ? "Draft saved" : "Not saved yet"}</span>
      ${draft ? button({ label: "Discard draft", variant: "ghost", action: "discard" }) : ""}
      ${button({ label: "Cancel", href: p ? `#/plans/${p.id}` : "#/plans" })}
      ${button({ label: "Save draft", action: "save" })}
      ${button({ label: "Publish…", icon: "rocket", variant: "primary", action: "publish", permission: "plans.publish" })}
    </div>`;

  let formEl = null;
  return {
    title,
    crumbs: [["Plans & Packages", "#/plans"], ...(p ? [[p.name, `#/plans/${p.id}`]] : []), [isNew ? "Create plan" : "Edit draft"]],
    html: body,
    mount: (root) => {
      formEl = root.querySelector("form");
      const update = () => {
        setHtml(root.querySelector("[data-checks]"), checks(collect(formEl)));
        root.querySelector("[data-dirty]").textContent = "Unsaved changes";
      };
      formEl.addEventListener("input", update);
      formEl.addEventListener("change", (event) => {
        const key = event.target.dataset.unlimited;
        if (key) {
          const field = formEl.elements[key];
          field.disabled = event.target.checked;
          field.required = !event.target.checked;
          if (!event.target.checked) field.value = "0";
        }
        update();
      });
      formEl.addEventListener("submit", (event) => event.preventDefault());
      root.querySelector(".editor-nav").addEventListener("click", (event) => {
        const id = event.target.closest("[data-jump]")?.dataset.jump;
        if (!id) return;
        for (const b of root.querySelectorAll("[data-jump]")) b.setAttribute("aria-current", String(b.dataset.jump === id));
        const target = root.querySelector(`#sec-${id}`);
        target.scrollIntoView({ block: "start", behavior: "smooth" });
        target.focus({ preventScroll: true });
      });
    },
    actions: {
      save: () => {
        const id = save(formEl);
        if (!id) return;
        toast("Draft saved");
        location.hash = `#/plans/${id}/edit`;
      },
      publish: () => {
        const errors = validateVersion(collect(formEl)).errors;
        const id = save(formEl);
        if (!id) return;
        location.hash = `#/plans/${id}/edit`;
        if (errors.length) {
          toast("Draft saved, but it cannot be published", { tone: "danger", detail: errors[0] });
          return;
        }
        setTimeout(() => publishDraft(id, () => {
          location.hash = `#/plans/${id}`;
        }), 0);
      },
      discard: () => discardDraft(p.id, () => {
        location.hash = p.versions.length > 1 ? `#/plans/${p.id}` : "#/plans";
      }),
    },
  };
}

