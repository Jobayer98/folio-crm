// One floating menu, one tooltip, one confirm dialog and toasts, shared by everything.
(function (root) {
  "use strict";
  const FolioNav = (root.FolioNav = root.FolioNav || {});
  const { esc, $, $$, trapTab } = FolioNav.dom;

  /* ---------- Menu / flyout ---------- */
  let float = null;

  function close({ restore = false } = {}) {
    if (!float) return;
    const { el, anchor } = float;
    float = null;
    el.remove();
    if (anchor?.isConnected) {
      if (anchor.hasAttribute("aria-expanded")) anchor.setAttribute("aria-expanded", "false");
      if (restore) anchor.focus();
    }
  }

  const clamp = (v, min, max) => Math.max(min, Math.min(v, max));

  function place(el, rect, side) {
    const gap = 6;
    const { offsetWidth: w, offsetHeight: h } = el;
    let x = side === "right" ? rect.right + gap : rect.left;
    let y = side === "right" ? rect.top : rect.bottom + gap;
    if (side !== "right" && y + h > innerHeight - 8) y = rect.top - h - gap;
    el.style.left = `${clamp(x, 8, innerWidth - w - 8)}px`;
    el.style.top = `${clamp(y, 8, innerHeight - h - 8)}px`;
  }

  /**
   * Opens `html` beside an anchor element (or a {x, y} point). `focus` moves the keyboard in; `onSelect(button)`
   * handles [data-value] clicks. Opening from the same anchor again closes it.
   */
  function open({ anchor, point, html, side = "below", role = "menu", label, focus = true, onSelect, hover = false }) {
    if (float && anchor && float.anchor === anchor && !point) {
      if (hover) return;
      close({ restore: true });
      return;
    }
    close();
    hideTip();
    const el = document.createElement("div");
    el.className = "float";
    el.setAttribute("role", role);
    if (label) el.setAttribute("aria-label", label);
    el.innerHTML = html;
    document.body.append(el);
    float = { el, anchor, hover };
    if (anchor?.hasAttribute("aria-expanded")) anchor.setAttribute("aria-expanded", "true");
    const rect = point ? { left: point.x, right: point.x, top: point.y, bottom: point.y - 6 } : anchor.getBoundingClientRect();
    place(el, rect, side);

    el.addEventListener("click", (e) => {
      const hit = e.target.closest("[data-value], a[href]");
      if (!hit || hit.getAttribute("aria-disabled") === "true") return;
      close({ restore: !hit.hasAttribute("href") });
      if (hit.dataset.value !== undefined) onSelect?.(hit);
    });
    el.addEventListener("keydown", (e) => {
      const items = $$(".float-item", el);
      const at = items.indexOf(document.activeElement);
      const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: items.length - 1 }[e.key];
      if (to !== undefined) { e.preventDefault(); items[(to + items.length) % items.length]?.focus(); return; }
      if (e.key === "Escape" || (e.key === "ArrowLeft" && side === "right") || e.key === "Tab") {
        e.preventDefault();
        e.stopPropagation();
        close({ restore: true });
      }
    });
    el.addEventListener("pointerleave", () => { if (float?.hover) scheduleClose(); });
    el.addEventListener("pointerenter", () => clearTimeout(closeTimer));
    if (focus) $(".float-item:not([aria-disabled='true'])", el)?.focus();
  }

  let closeTimer = 0;
  function scheduleClose() {
    clearTimeout(closeTimer);
    closeTimer = setTimeout(() => { if (float?.hover && !float.el.contains(document.activeElement)) close(); }, 220);
  }

  /* ---------- Tooltip ---------- */
  let tip = null;
  function showTip(target, text, side = "right") {
    hideTip();
    if (float?.anchor === target) return;
    tip = document.createElement("div");
    tip.className = "tip";
    tip.setAttribute("role", "tooltip");
    tip.textContent = text;
    document.body.append(tip);
    const r = target.getBoundingClientRect();
    const x = side === "right" ? r.right + 8 : r.left;
    const y = side === "right" ? r.top + (r.height - tip.offsetHeight) / 2 : r.bottom + 6;
    tip.style.left = `${clamp(x, 8, innerWidth - tip.offsetWidth - 8)}px`;
    tip.style.top = `${clamp(y, 8, innerHeight - tip.offsetHeight - 8)}px`;
  }
  function hideTip() { tip?.remove(); tip = null; }

  /* ---------- Toast and confirm ---------- */
  function toast(text) {
    const region = $("#toasts");
    const t = document.createElement("div");
    t.className = "toast toast-in";
    t.innerHTML = `${FolioNav.icons.icon("check")}<span class="toast-body">${esc(text)}</span>`;
    region.replaceChildren(t); // one at a time: a stack would cover the sidebar and the page
    setTimeout(() => t.remove(), 3500);
  }

  function confirm({ title, body, confirmLabel, cancelLabel = "Cancel", onConfirm, onCancel }) {
    close();
    const opener = document.activeElement;
    const el = document.createElement("div");
    el.className = "dialog-scrim";
    el.innerHTML = `<div class="dialog" role="alertdialog" aria-modal="true" aria-labelledby="cf-t" aria-describedby="cf-b">
<div class="dialog-head"><h2 id="cf-t">${esc(title)}</h2></div><div class="dialog-body" id="cf-b"><p>${esc(body)}</p></div>
<div class="dialog-foot"><button type="button" class="btn btn-secondary" data-no>${esc(cancelLabel)}</button><button type="button" class="btn btn-primary" data-yes>${esc(confirmLabel)}</button></div></div>`;
    document.body.append(el);
    const done = (yes) => { el.remove(); opener?.focus?.(); (yes ? onConfirm : onCancel)?.(); };
    el.addEventListener("click", (e) => {
      if (e.target.closest("[data-yes]")) done(true);
      else if (e.target.closest("[data-no]") || e.target === el) done(false);
    });
    el.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { e.stopPropagation(); done(false); }
      trapTab(e, el);
    });
    $("[data-no]", el).focus();
  }

  document.addEventListener("pointerdown", (e) => {
    hideTip();
    if (float && !float.el.contains(e.target) && !float.anchor?.contains(e.target)) close();
  });
  addEventListener("resize", () => { close(); hideTip(); });

  FolioNav.overlays = {
    open, close, scheduleClose, showTip, hideTip, toast, confirm,
    keepOpen: () => clearTimeout(closeTimer),
    get anchor() { return float?.anchor ?? null; },
    get element() { return float?.el ?? null; },
  };
})(globalThis);
