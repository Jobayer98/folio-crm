/**
 * Hash routing. A page is a function `(ctx) => view`, where a view is
 * { title, crumbs, html, mount?, actions? }. Data changes re-render the current page in place.
 */
import { destroyCharts, mountCharts } from "./components/charts.js";
import { mountRanges } from "./components/daterange.js";
import { navItem } from "./components/navigation.js";
import { closeAll, closeMenu, hideTooltip } from "./components/overlays.js";
import { renderShell, renderTopbar, scrollActiveIntoView } from "./components/shell.js";
import { deniedState, errorState, notFoundState, pageSkeleton } from "./components/ui.js";
import { store } from "./store.js";
import { $, $$, on } from "./utils/dom.js";
import { setHtml } from "./utils/html.js";
import { routes } from "./routes.js";

let current = null;
let loadTimer = null;
let visited = false;

export function parseHash(hash = location.hash) {
  const [path, search = ""] = hash.replace(/^#\/?/, "").split("?");
  return { parts: path.split("/").filter(Boolean).map(decodeURIComponent), query: new URLSearchParams(search), path };
}

export const navigate = (hash) => {
  if (location.hash === hash) refresh();
  else location.hash = hash;
};

function match(parts) {
  for (const route of routes) {
    const pattern = route.path.split("/");
    if (pattern.length !== parts.length) continue;
    const params = {};
    if (pattern.every((segment, i) => (segment.startsWith(":") ? ((params[segment.slice(1)] = parts[i]), true) : segment === parts[i]))) return { route, params };
  }
  return null;
}

function paint(view, { keepPosition = false, focusSelector = null } = {}) {
  const page = $("#page");
  const scrollY = window.scrollY;
  const active = document.activeElement;
  const restore = focusSelector ?? (keepPosition && page.contains(active) ? selectorFor(active) : null);
  const openDetails = keepPosition ? $$("details", page).map((d) => d.open) : [];
  destroyCharts();
  // A fresh container per render drops listeners the previous view attached to it.
  const root = document.createElement("div");
  root.className = "stack";
  root.style.gap = "var(--s-5)";
  setHtml(root, view.html);
  page.replaceChildren(root);
  document.title = `${view.title} · Folio Platform Admin`;
  renderTopbar(view.crumbs);
  view.mount?.(root);
  mountCharts(root);
  mountRanges(root, (selector) => refresh(selector));
  on(root, "click", "[data-action]", (event, node) => {
    if (node.getAttribute("aria-disabled") === "true") return;
    event.preventDefault();
    view.actions?.[node.dataset.action]?.(node.dataset.arg, node);
    globalActions[node.dataset.action]?.(node);
  });
  if (keepPosition) {
    $$("details", page).forEach((d, i) => {
      if (openDetails[i]) d.open = true;
    });
    window.scrollTo(0, scrollY);
    if (restore) $(restore, page)?.focus({ preventScroll: true });
  }
}

function selectorFor(element) {
  if (element.id) return `#${CSS.escape(element.id)}`;
  const { action, arg, t, key, preset } = element.dataset;
  if (action) return `[data-action="${action}"]${arg !== undefined ? `[data-arg="${CSS.escape(arg)}"]` : ""}`;
  if (t) return `[data-t="${t}"]${key ? `[data-key="${key}"]` : ""}`;
  if (preset) return `[data-preset="${preset}"]`;
  if (element.name) return `[name="${element.name}"]${element.type === "checkbox" ? `[value="${CSS.escape(element.value)}"]` : ""}`;
  return null;
}

export const globalActions = {};

function resolve() {
  const { parts, query, path } = parseHash();
  const found = match(parts.length ? parts : ["overview"]);
  if (!found) return { section: "overview", view: () => ({ title: "Page not found", crumbs: [["Overview", "#/overview"], ["Page not found"]], html: notFoundState("This page", "#/overview") }), path };
  const { route, params } = found;
  const section = route.section ?? route.path.split("/")[0];
  const permission = route.permission ?? navItem(section)?.permission;
  if (!store.can(permission)) {
    return { section, view: () => ({ title: "Access denied", crumbs: [["Overview", "#/overview"], [navItem(section)?.label ?? "Access denied"]], html: deniedState(store.role().name) }), path };
  }
  return { section, view: () => route.page({ params, query, path }), path, detail: parts.length > 1 };
}

/** Full navigation: close overlays, load (skeleton or error when simulated), render, focus. */
export function render() {
  clearTimeout(loadTimer);
  closeAll();
  const next = resolve();
  const samePath = current?.path === next.path;
  current = next;
  renderShell(next.section);
  const page = $("#page");

  const show = () => {
    paint(next.view());
    scrollActiveIntoView();
  };
  const load = () => {
    if (store.prefs.fail) {
      paint({ title: "Page did not load", crumbs: [["Overview", "#/overview"], ["Error"]], html: errorState(), actions: { "retry-page": () => render() } });
      return;
    }
    show();
  };

  if (!samePath) window.scrollTo(0, 0);
  if (store.prefs.slow) {
    destroyCharts();
    setHtml(page, pageSkeleton(next.detail ? "detail" : "list"));
    loadTimer = setTimeout(load, 900);
  } else load();

  // Move focus to the new content for keyboard and screen reader users, but not on first load.
  if (visited) page.focus({ preventScroll: true });
  visited = true;
}

/** Re-render the current page after a data change, keeping scroll position and focus. */
export function refresh(focusSelector) {
  if (!current) return;
  closeMenu();
  hideTooltip();
  const next = resolve();
  current = next;
  renderShell(next.section);
  paint(next.view(), { keepPosition: true, focusSelector });
}

export function startRouter() {
  window.addEventListener("hashchange", render);
  store.subscribe(() => refresh());
  render();
}
