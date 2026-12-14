/** Prototype-only controls: preview a role, simulate slowness or failure, reset the data. */
import { store } from "../store.js";
import { html } from "../utils/html.js";
import { select, switchControl } from "./forms.js";
import { closeAll, confirmAction, openModal, toast } from "./overlays.js";
import { resetTableState } from "./table.js";
import { button, callout } from "./ui.js";

const toggle = (name, label, detail, checked) =>
  html`<div class="row between"><div><div class="medium small">${label}</div><div class="xsmall muted">${detail}</div></div>${switchControl({ name, label, checked })}</div>`;

export function openPrototypeControls() {
  const roles = store.state.roles.map((r) => [r.id, r.name]);
  openModal({
    title: "Prototype controls",
    description: "These change how the demo behaves. They are not part of the product.",
    submitLabel: "Apply",
    pendingLabel: "Applying…",
    alwaysSucceeds: true,
    body: html`
      ${callout("neutral", "info", html`<span class="small">Permissions here only hide and disable things in the browser. A real server must check every request.</span>`)}
      ${select({ name: "previewRole", label: "Preview the portal as", options: roles, value: store.role().id })}
      ${toggle("slow", "Simulate a slow network", "Pages show skeletons and actions stay pending longer.", store.prefs.slow)}
      ${toggle("fail", "Simulate failures", "Page loads and actions fail, so error states can be seen.", store.prefs.fail)}
      <div class="row between"><div><div class="medium small">Demo data</div><div class="xsmall muted">Discard every change made in this browser.</div></div>${button({ label: "Reset demo data", icon: "rotate-ccw", variant: "danger-soft", size: "sm", attrs: "data-reset" })}</div>`,
    onMount: (overlay) => overlay.querySelector("[data-reset]").addEventListener("click", resetDemo),
    onSubmit: (values) => {
      store.prefs.previewRole = values.previewRole === store.admin().roleId ? null : values.previewRole;
      store.setPref("slow", values.slow, { silent: true });
      store.setPref("fail", values.fail);
      toast("Prototype controls updated", { tone: "info" });
    },
  });
}

export function resetDemo() {
  confirmAction({
    title: "Reset demo data?",
    impact: ["Every change you made is discarded.", "Preferences such as hidden columns and the preview role are cleared."],
    confirmLabel: "Reset data",
    danger: true,
    alwaysSucceeds: true,
    onConfirm: () => {
      closeAll();
      resetTableState();
      store.reset();
      location.hash = "#/overview";
      toast("Demo data reset");
    },
  });
}

const SHORTCUTS = [
  ["Search everything", "Ctrl K"], ["Search (no modifier)", "/"], ["Collapse or expand the sidebar", "["],
  ["Go to overview", "G then O"], ["Go to businesses", "G then B"], ["Go to users", "G then U"], ["Go to support", "G then S"],
  ["This list", "?"], ["Close a dialog or menu", "Esc"],
];

export function openShortcuts() {
  openModal({
    title: "Keyboard shortcuts",
    body: html`<ul class="stack-sm">${SHORTCUTS.map(([what, keys]) => html`<li class="row between small"><span>${what}</span><kbd class="kbd">${keys}</kbd></li>`)}</ul>`,
  });
}
