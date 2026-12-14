// Small DOM helpers. Every piece of text that came from configuration or storage goes through esc().
(function (root) {
  "use strict";
  const FolioNav = (root.FolioNav = root.FolioNav || {});
  const MAP = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  const esc = (value) => String(value).replace(/[&<>"']/g, (c) => MAP[c]);
  const $ = (sel, from = document) => from.querySelector(sel);
  const $$ = (sel, from = document) => [...from.querySelectorAll(sel)];
  const focusable = (from) =>
    $$('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea, [tabindex]:not([tabindex="-1"])', from)
      .filter((el) => el.getClientRects().length && getComputedStyle(el).visibility !== "hidden");

  /** Keeps Tab inside `container`. */
  function trapTab(event, container) {
    if (event.key !== "Tab") return;
    const list = focusable(container);
    if (!list.length) return;
    const first = list[0];
    const last = list[list.length - 1];
    if (event.shiftKey && (document.activeElement === first || !container.contains(document.activeElement))) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && (document.activeElement === last || !container.contains(document.activeElement))) { event.preventDefault(); first.focus(); }
  }

  FolioNav.dom = { esc, $, $$, focusable, trapTab };
})(globalThis);
