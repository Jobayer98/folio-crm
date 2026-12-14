/** Plan version rules shared by the plan pages: differences, validation, publishing, archiving. */
import { confirmAction, toast } from "../../components/overlays.js";
import { ADDONS, ENTITLEMENTS, MODULES } from "../../data/catalog.js";
import { currentVersion, draftVersion, moduleAvailability, moduleByKey, plan, subscribersOf } from "../../selectors.js";
import { store } from "../../store.js";
import { limitText, money, nowIso, plural } from "../../utils/format.js";
import { html } from "../../utils/html.js";

export const entitlementText = (def, value) => {
  if (def.type === "boolean") return value ? "Included" : "Not included";
  if (value === 0) return "Not included";
  return `${limitText(value)}${def.type === "quota" && value !== "unlimited" ? " / month" : ""}`;
};

/** Human-readable differences between two versions. */
export function diffVersions(from, to) {
  if (!from) return ["First version of this plan."];
  const out = [];
  const add = (label, a, b) => {
    if (a !== b) out.push(`${label}: ${a} → ${b}`);
  };
  add("Monthly price", money(from.pricing.monthly), money(to.pricing.monthly));
  add("Annual price", money(from.pricing.annual), money(to.pricing.annual));
  add("Trial", `${from.trialDays} days`, `${to.trialDays} days`);
  for (const def of ENTITLEMENTS) add(def.label, entitlementText(def, from.entitlements[def.key]), entitlementText(def, to.entitlements[def.key]));
  for (const m of MODULES) {
    const [had, has] = [from.modules.includes(m.key), to.modules.includes(m.key)];
    if (had !== has) out.push(`${m.name} module ${has ? "added" : "removed"}`);
  }
  for (const a of ADDONS) {
    const [had, has] = [from.addons.includes(a.id), to.addons.includes(a.id)];
    if (had !== has) out.push(`Add-on “${a.name}” ${has ? "offered" : "withdrawn"}`);
  }
  return out;
}

/** Errors block publishing; warnings are shown and allowed. */
export function validateVersion(version) {
  const errors = [];
  const warnings = [];
  const { modules, entitlements: e, pricing } = version;
  if (!modules.length) errors.push("Include at least one module.");
  for (const key of modules) {
    const module = moduleByKey(key);
    const missing = module.deps.filter((d) => !modules.includes(d));
    if (missing.length) errors.push(`${module.name} needs ${missing.map((d) => moduleByKey(d).name).join(" and ")}.`);
    const availability = moduleAvailability(key);
    if (availability === "planned") errors.push(`${module.name} is not available yet and cannot be sold.`);
    else if (availability !== "ga") warnings.push(`${module.name} is ${availability === "beta" ? "in beta" : "a private preview"}; say so where the plan is sold.`);
  }
  for (const def of ENTITLEMENTS.filter((d) => d.module)) {
    const value = e[def.key];
    const granted = def.type === "boolean" ? value : value !== 0;
    if (granted && !modules.includes(def.module)) errors.push(`${def.label} needs the ${moduleByKey(def.module).name} module.`);
    if (modules.includes(def.module) && (def.type === "quota") && value === 0 && def.key !== "ai_credits") warnings.push(`${moduleByKey(def.module).name} is included but ${def.label.toLowerCase()} is 0.`);
  }
  if (e.members !== "unlimited" && e.members < 1) errors.push("Allow at least one team member.");
  if (e.workspaces !== "unlimited" && e.workspaces < 1) errors.push("Allow at least one workspace.");
  if (pricing.annual > pricing.monthly * 12) warnings.push("The annual price is higher than twelve monthly payments.");
  if (pricing.monthly > 0 && pricing.annual < pricing.monthly * 7) warnings.push("The annual price is more than 40% below monthly billing.");
  return { errors, warnings };
}

export function publishDraft(planId, onDone) {
  const p = plan(planId);
  const draft = draftVersion(p);
  const current = p.versions.find((v) => v.status === "published");
  const { errors, warnings } = validateVersion(draft);
  const subscribers = subscribersOf(planId).length;
  if (errors.length) {
    toast("This draft cannot be published yet", { tone: "danger", detail: errors[0] });
    return;
  }
  const changes = diffVersions(current, draft);
  confirmAction({
    title: `Publish ${p.name} v${draft.version}?`,
    description: "A published version can never be edited. Later changes start a new draft.",
    confirmLabel: "Publish version",
    tone: "warning",
    impact: [
      `New subscriptions and plan changes use v${draft.version} from now.`,
      current ? `${plural(subscribers, "current subscription")} stay on their own version and price.` : "Nobody is subscribed yet.",
      ...warnings,
    ],
    extra: html`<div><div class="section-title">${current ? `Changes from v${current.version}` : "Contents"}</div><ul class="stack-sm small">${changes.slice(0, 12).map((c) => html`<li>${c}</li>`)}${changes.length > 12 ? html`<li class="muted">and ${changes.length - 12} more</li>` : ""}</ul></div>`,
    typeToConfirm: p.name,
    onConfirm: () => {
      store.update((state) => {
        const record = state.plans.find((x) => x.id === planId);
        for (const v of record.versions) if (v.status === "published") v.status = "superseded";
        const target = record.versions.find((v) => v.status === "draft");
        Object.assign(target, { status: "published", publishedAt: nowIso(), publishedBy: store.admin().id });
        record.status = "active";
        store.audit({ action: "plan.published", resourceType: "plan", resourceId: planId, before: { version: current?.version ?? null }, after: { version: target.version } });
      });
      toast(`${p.name} v${draft.version} published`);
      onDone?.();
    },
  });
}

export function archivePlan(planId) {
  const p = plan(planId);
  const isDefault = store.state.settings.subscriptions.defaultPlanId === planId;
  if (isDefault) {
    toast("The default plan cannot be archived", { tone: "danger", detail: "Choose another default under Platform Settings, Subscription defaults." });
    return;
  }
  confirmAction({
    title: `Archive ${p.name}?`,
    danger: true,
    confirmLabel: "Archive plan",
    impact: ["It disappears from plan selection; no new subscriptions can use it.", `${plural(subscribersOf(planId).length, "current subscription")} continue unchanged.`, "Version history is kept."],
    reason: { placeholder: "Why this plan is being retired" },
    onConfirm: ({ note }) => {
      store.update((state) => {
        const record = state.plans.find((x) => x.id === planId);
        const before = record.status;
        record.status = "archived";
        record.archivedAt = nowIso();
        store.audit({ action: "plan.archived", resourceType: "plan", resourceId: planId, reason: note, before: { status: before }, after: { status: "archived" } });
      });
      toast(`${p.name} archived`);
    },
  });
}

export function discardDraft(planId, onDone) {
  const p = plan(planId);
  const draft = draftVersion(p);
  const onlyVersion = p.versions.length === 1;
  confirmAction({
    title: onlyVersion ? `Delete the ${p.name} draft?` : `Discard ${p.name} v${draft.version}?`,
    danger: true,
    confirmLabel: onlyVersion ? "Delete draft plan" : "Discard draft",
    impact: [onlyVersion ? "The plan was never published, so it is removed." : `Unpublished changes are lost. v${currentVersion(p).version} stays current.`],
    onConfirm: () => {
      // Leave the plan's page before it disappears from under it.
      if (onlyVersion) location.hash = "#/plans";
      store.update((state) => {
        const record = state.plans.find((x) => x.id === planId);
        record.versions = record.versions.filter((v) => v.status !== "draft");
        if (!record.versions.length) state.plans = state.plans.filter((x) => x.id !== planId);
        store.audit({ action: "plan.draft_discarded", resourceType: "plan", resourceId: planId, before: { version: draft.version } });
      });
      toast("Draft discarded");
      onDone?.();
    },
  });
}
