/**
 * Modals, drawers, menus, toasts and tooltips. Dialogs trap focus, close on Escape and hand
 * focus back to whatever opened them.
 */
import { store } from "../store.js";
import { $, focusables, on } from "../utils/dom.js";
import { html, raw, setHtml } from "../utils/html.js";
import { validateForm } from "./forms.js";
import { icon } from "./ui.js";

const stack = [];
const host = () => $("#overlays") ?? document.body;

function push(element, { onClose, dismissible = true } = {}) {
  closeMenu();
  hideTooltip();
  const opener = document.activeElement;
  const openerKey = opener?.closest?.("[data-arg], [id]");
  const entry = { element, onClose, dismissible, opener, openerSelector: openerKey?.dataset?.action ? `[data-action="${openerKey.dataset.action}"]${openerKey.dataset.arg ? `[data-arg="${openerKey.dataset.arg}"]` : ""}` : openerKey?.id ? `#${openerKey.id}` : null };
  stack.push(entry);
  host().append(element);
  setBackgroundInert(true);
  const target = element.querySelector("[autofocus]") ?? element.querySelector("input, select, textarea") ?? focusables(element)[0];
  target?.focus();
  return entry;
}

function setBackgroundInert(value) {
  for (const node of document.querySelectorAll(".shell, .auth")) node.inert = value;
}

export function closeTop() {
  const entry = stack.pop();
  if (!entry) return;
  entry.element.remove();
  if (!stack.length) setBackgroundInert(false);
  entry.onClose?.();
  // The page may have re-rendered behind the dialog; find the same control again.
  const back = entry.opener?.isConnected ? entry.opener : entry.openerSelector ? $(entry.openerSelector) : null;
  (back ?? $("#page"))?.focus?.({ preventScroll: true });
}

export function closeAll() {
  closeMenu();
  hideTooltip();
  while (stack.length) {
    const entry = stack.pop();
    entry.element.remove();
    entry.onClose?.();
  }
  setBackgroundInert(false);
}

export const hasOverlay = () => stack.length > 0;

document.addEventListener("keydown", (event) => {
  const entry = stack.at(-1);
  if (!entry) return;
  if (event.key === "Escape") {
    event.preventDefault();
    if ($(".menu")) closeMenu(true);
    else if (entry.dismissible) closeTop();
    return;
  }
  if (event.key === "Tab") {
    const items = focusables(entry.element);
    if (!items.length) return;
    const first = items[0];
    const last = items.at(-1);
    if (event.shiftKey && (document.activeElement === first || !entry.element.contains(document.activeElement))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (document.activeElement === last || !entry.element.contains(document.activeElement))) {
      event.preventDefault();
      first.focus();
    }
  }
});

const wait = () => new Promise((resolve) => setTimeout(resolve, store.prefs.slow ? 1200 : 300));

/**
 * A form dialog. Fields are validated on submit (plus any `rules(values)`), then
 * `onSubmit(values, form)` runs; return `false` to stay open.
 * With "Simulate failures" on, the request "fails": the dialog stays open with its values.
 */
export function openModal({ title, description, body, size = "", submitLabel, cancelLabel = "Cancel", danger = false, pendingLabel = "Saving…", rules, alwaysSucceeds = false, onSubmit, onMount }) {
  const id = `dlg${stack.length}_${title.length}`;
  const overlay = document.createElement("div");
  overlay.className = "overlay";
  setHtml(overlay, html`<div class="modal" role="${danger ? "alertdialog" : "dialog"}" aria-modal="true" aria-labelledby="${id}" data-size="${size}">
    <form novalidate>
      <header class="modal-head"><div class="grow"><h2 id="${id}">${title}</h2>${description ? html`<p>${description}</p>` : ""}</div>
        <button type="button" class="btn btn-ghost btn-icon btn-sm" data-close aria-label="Close">${icon("x")}</button></header>
      <div class="modal-body"><div data-failure></div>${body}</div>
      <footer class="modal-foot">
        <button type="button" class="btn" data-close>${submitLabel ? cancelLabel : "Close"}</button>
        ${submitLabel ? html`<button type="submit" class="btn ${danger ? "btn-danger" : "btn-primary"}">${submitLabel}</button>` : ""}
      </footer>
    </form></div>`);

  const entry = push(overlay);
  const form = overlay.querySelector("form");
  on(overlay, "click", "[data-close]", closeTop);
  overlay.addEventListener("mousedown", (event) => {
    if (event.target === overlay) closeTop();
  });

  let busy = false;
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (busy) return;
    const values = validateForm(form, rules);
    if (values === null) return;
    busy = true;
    const submit = form.querySelector('[type="submit"]');
    const label = submit.innerHTML;
    setHtml(submit, html`<span class="spinner" aria-hidden="true"></span>${pendingLabel}`);
    submit.setAttribute("aria-disabled", "true");
    setHtml(form.querySelector("[data-failure]"), "");
    await wait();
    busy = false;
    if (!entry.element.isConnected) return;
    submit.innerHTML = label;
    submit.removeAttribute("aria-disabled");
    if (store.prefs.fail && !alwaysSucceeds) {
      const failure = form.querySelector("[data-failure]");
      setHtml(failure, html`<div class="callout" data-tone="danger" role="alert">${icon("triangle-alert")}<div class="grow"><strong>The request failed.</strong> Nothing was changed. Your entries are still here; try again. <span class="mono">req_demo_5f3a91</span></div></div>`);
      failure.scrollIntoView({ block: "nearest" });
      return;
    }
    // Close first, so a handler that opens a follow-up dialog stacks it correctly.
    const depth = stack.indexOf(entry);
    const result = onSubmit?.(values, form);
    if (result !== false && stack[depth] === entry) {
      stack.splice(depth, 1);
      entry.element.remove();
      if (!stack.length) setBackgroundInert(false);
      if (!stack.length) {
        const back = entry.opener?.isConnected ? entry.opener : entry.openerSelector ? $(entry.openerSelector) : null;
        (back ?? $("#page"))?.focus?.({ preventScroll: true });
      }
    }
  });
  onMount?.(overlay, form);
  return overlay;
}

export function openDrawer({ title, subtitle, body, footer, onMount, onClose }) {
  const overlay = document.createElement("div");
  overlay.className = "overlay is-drawer";
  setHtml(overlay, html`<aside class="drawer" role="dialog" aria-modal="true" aria-labelledby="drawer-title">
    <header class="drawer-head"><div class="grow"><h2 id="drawer-title">${title}</h2>${subtitle ? html`<p class="small muted">${subtitle}</p>` : ""}</div>
      <button type="button" class="btn btn-ghost btn-icon btn-sm" data-close aria-label="Close" autofocus>${icon("x")}</button></header>
    <div class="drawer-body">${body}</div>
    ${footer ? html`<footer class="drawer-foot">${footer}</footer>` : ""}
  </aside>`);
  push(overlay, { onClose });
  on(overlay, "click", "[data-close]", closeTop);
  overlay.addEventListener("mousedown", (event) => {
    if (event.target === overlay) closeTop();
  });
  onMount?.(overlay);
  return overlay;
}

/** A custom overlay (the command palette). */
export function openOverlay(element) {
  return push(element);
}

/* ---------- Menus ---------- */

let menu = null;

export function closeMenu(refocus = false) {
  if (!menu) return;
  menu.element.remove();
  menu.anchor?.setAttribute("aria-expanded", "false");
  if (refocus) menu.anchor?.focus();
  menu = null;
}

function position(element, anchor) {
  const r = anchor.getBoundingClientRect();
  const w = element.offsetWidth;
  const h = element.offsetHeight;
  let left = r.right - w;
  if (left < 8) left = Math.min(r.left, window.innerWidth - w - 8);
  let top = r.bottom + 4;
  if (top + h > window.innerHeight - 8) top = Math.max(8, r.top - h - 4);
  element.style.left = `${Math.max(8, left)}px`;
  element.style.top = `${top}px`;
}

/** Opens a floating panel next to `anchor`; a second call on the same anchor closes it. */
export function openPopover(anchor, content, { className = "", role = "dialog", label, onMount } = {}) {
  if (menu?.anchor === anchor) {
    closeMenu(true);
    return null;
  }
  closeMenu();
  hideTooltip();
  const element = document.createElement("div");
  element.className = `menu ${className}`;
  element.setAttribute("role", role);
  if (label) element.setAttribute("aria-label", label);
  setHtml(element, content);
  // Inside the dialog when there is one, so the focus trap and `inert` do not shut the menu out.
  (stack.at(-1)?.element ?? document.body).append(element);
  anchor.setAttribute("aria-expanded", "true");
  menu = { element, anchor };
  position(element, anchor);
  onMount?.(element);
  (element.querySelector('[role^="menuitem"]:not(:disabled), input, button, a') ?? element).focus();
  element.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      closeMenu(true);
      return;
    }
    if (event.key === "Tab") {
      closeMenu(true);
      return;
    }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    const items = [...element.querySelectorAll('[role^="menuitem"]:not(:disabled), a.notif, button.notif')];
    if (!items.length) return;
    event.preventDefault();
    const at = items.indexOf(document.activeElement);
    const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : (at + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
    items[next].focus();
  });
  return element;
}

/**
 * items: {label, icon, onSelect, href, danger, disabled, permission} | "separator" | {heading}
 */
export function openMenu(anchor, items, { header, label = "Actions" } = {}) {
  const list = items.filter(Boolean);
  const content = html`${header ? html`<div class="menu-head">${header}</div>` : ""}${list.map((item, index) => {
    if (item === "separator") return html`<div class="menu-sep" role="separator"></div>`;
    if (item.heading) return html`<div class="menu-label" role="presentation">${item.heading}</div>`;
    const denied = item.permission && !store.can(item.permission);
    if (item.href && !denied) return html`<a class="menu-item" role="menuitem" href="${item.href}" data-index="${index}">${item.icon ? icon(item.icon) : ""}${item.label}</a>`;
    return html`<button type="button" class="menu-item" role="menuitem" data-index="${index}" ${item.danger ? raw("data-danger") : ""} ${denied || item.disabled ? raw("disabled") : ""} ${denied ? raw('title="Your role does not allow this"') : ""}>${item.icon ? icon(item.icon) : ""}${item.label}</button>`;
  })}`;
  openPopover(anchor, content, {
    role: "menu",
    label,
    onMount: (element) => {
      on(element, "click", ".menu-item", (_event, node) => {
        const item = list[Number(node.dataset.index)];
        closeMenu(true);
        item.onSelect?.();
      });
    },
  });
}

document.addEventListener("mousedown", (event) => {
  if (menu && !menu.element.contains(event.target) && !menu.anchor.contains(event.target)) closeMenu();
});
window.addEventListener("resize", () => closeMenu());

/* ---------- Toasts ---------- */

export function toast(title, { detail, tone = "success" } = {}) {
  let region = $(".toasts");
  if (!region) {
    region = document.createElement("div");
    region.className = "toasts";
    region.setAttribute("role", "status");
    region.setAttribute("aria-live", "polite");
    document.body.append(region);
  }
  const node = document.createElement("div");
  node.className = "toast";
  node.dataset.tone = tone;
  setHtml(node, html`${icon(tone === "danger" ? "triangle-alert" : tone === "info" ? "info" : "circle-check")}<div class="grow"><strong class="medium">${title}</strong>${detail ? html`<p>${detail}</p>` : ""}</div><button type="button" class="btn btn-ghost btn-icon btn-sm" aria-label="Dismiss">${icon("x")}</button>`);
  node.querySelector("button").addEventListener("click", () => node.remove());
  region.append(node);
  while (region.children.length > 3) region.firstElementChild.remove();
  setTimeout(() => node.remove(), tone === "danger" ? 8000 : 5000);
}

/**
 * For one-click actions without a dialog: runs `change` unless failures are simulated, and
 * only reports success after it has happened.
 */
export function perform(change, success, detail) {
  if (store.prefs.fail) {
    toast("The request failed", { tone: "danger", detail: "Nothing was changed. Turn off “Simulate failures” in prototype controls." });
    return false;
  }
  change();
  if (success) toast(success, { detail });
  return true;
}

/* ---------- Tooltips ---------- */

let tip = null;
let tipTarget = null;

export function hideTooltip() {
  tip?.remove();
  tip = null;
  tipTarget = null;
}

function showTooltip(target) {
  const text = target.dataset.tip;
  if (!text || target === tipTarget || target.getAttribute("aria-expanded") === "true") return;
  if (target.dataset.tipWhen === "collapsed" && document.querySelector(".shell")?.dataset.collapsed !== "true") return;
  hideTooltip();
  tipTarget = target;
  tip = document.createElement("div");
  tip.className = "tooltip";
  tip.setAttribute("role", "tooltip");
  tip.textContent = text;
  document.body.append(tip);
  const r = target.getBoundingClientRect();
  const beside = target.dataset.tipSide === "right";
  let left = beside ? r.right + 8 : r.left + r.width / 2 - tip.offsetWidth / 2;
  let top = beside ? r.top + r.height / 2 - tip.offsetHeight / 2 : r.bottom + 6;
  if (!beside && top + tip.offsetHeight > window.innerHeight - 4) top = r.top - tip.offsetHeight - 6;
  left = Math.max(4, Math.min(left, window.innerWidth - tip.offsetWidth - 4));
  tip.style.left = `${left}px`;
  tip.style.top = `${Math.max(4, top)}px`;
}

document.addEventListener("mouseover", (event) => {
  const target = event.target.closest?.("[data-tip]");
  if (target) showTooltip(target);
  else hideTooltip();
});
document.addEventListener("focusin", (event) => {
  const target = event.target.closest?.("[data-tip]");
  if (target?.matches(":focus-visible")) showTooltip(target);
  else hideTooltip();
});
document.addEventListener("click", hideTooltip);
window.addEventListener("scroll", hideTooltip, true);

/* ---------- Confirmation ---------- */

/**
 * A sensitive action: says what will happen, can require a reason and a typed name.
 * `onConfirm(values)` receives {reason, note}.
 */
export function confirmAction({ title, description, impact = [], confirmLabel = "Confirm", danger = false, reason, typeToConfirm, extra, rules, alwaysSucceeds, onConfirm, pendingLabel = "Working…", tone = danger ? "danger" : "warning" }) {
  const body = html`
    ${impact.length ? html`<div class="callout" data-tone="${tone}">${icon("triangle-alert")}<div class="grow"><strong>What happens</strong><ul>${impact.map((line) => html`<li>${line}</li>`)}</ul></div></div>` : ""}
    ${extra ?? ""}
    ${reason ? html`
      ${reason.options ? html`<div class="field"><label for="c-reason">Reason<span class="req" aria-hidden="true">*</span></label><select class="select" id="c-reason" name="reason" required><option value="">Choose a reason</option>${reason.options.map((o) => html`<option>${o}</option>`)}</select></div>` : ""}
      <div class="field"><label for="c-note">${reason.options ? "Details" : "Reason"}<span class="req" aria-hidden="true">*</span></label><textarea class="textarea" id="c-note" name="note" required minlength="10" maxlength="500" placeholder="${reason.placeholder ?? "Recorded in the audit log"}"></textarea><span class="hint">At least 10 characters. Saved to the audit log.</span></div>` : ""}
    ${typeToConfirm ? html`<div class="field"><label for="c-type">Type <strong>${typeToConfirm}</strong> to confirm<span class="req" aria-hidden="true">*</span></label><input class="input" id="c-type" name="typed" required autocomplete="off" data-must-equal="${typeToConfirm}"></div>` : ""}`;
  return openModal({
    title, description, body, danger, submitLabel: confirmLabel, pendingLabel, rules, alwaysSucceeds,
    onSubmit: (values) => onConfirm(values),
  });
}
