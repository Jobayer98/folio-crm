/** Sidebar, header and the menus that live in them. */
import { admin as adminById, role as roleById, systemStatus } from "../selectors.js";
import { store } from "../store.js";
import { $, $$, on } from "../utils/dom.js";
import { relative } from "../utils/format.js";
import { html, raw, setHtml } from "../utils/html.js";
import { NAV } from "./navigation.js";
import { closeMenu, openMenu, openPopover, toast } from "./overlays.js";
import { openPalette } from "./palette.js";
import { openPrototypeControls, openShortcuts } from "./demo.js";
import { avatar, emptyState, icon } from "./ui.js";

const RAIL = window.matchMedia("(max-width: 1199.98px)");
const MOBILE = window.matchMedia("(max-width: 899.98px)");
let activeSection = "overview";
let drawerOpen = false;

export const isCollapsed = () => !MOBILE.matches && (store.prefs.collapsed ?? RAIL.matches);

export function toggleSidebar() {
  if (MOBILE.matches) setDrawer(!drawerOpen);
  else store.setPref("collapsed", !isCollapsed());
}

function setDrawer(open) {
  drawerOpen = open && MOBILE.matches;
  const shell = $(".shell");
  shell.dataset.drawer = String(drawerOpen);
  $(".main-col").inert = drawerOpen;
  $(".menu-btn")?.setAttribute("aria-expanded", String(drawerOpen));
  if (drawerOpen) $(".sidebar .sb-home").focus();
}

export function mountShell() {
  const app = $("#app");
  setHtml(app, html`<a class="skip-link" href="#page">Skip to content</a>
    <div class="shell">
      <aside class="sidebar" id="sidebar" aria-label="Platform navigation"></aside>
      <div class="sb-scrim" data-shell="close-drawer"></div>
      <div class="main-col">
        <header class="topbar"></header>
        <main class="page" id="page" tabindex="-1"></main>
      </div>
    </div>
    <div id="overlays"></div>`);
  // "#page" is a route-like hash, so the skip link moves focus itself.
  app.querySelector(".skip-link").addEventListener("click", (event) => {
    event.preventDefault();
    $("#page").focus();
  });

  on(app, "click", "[data-shell]", (_event, node) => {
    const actions = {
      "collapse": toggleSidebar,
      "open-drawer": () => setDrawer(true),
      "close-drawer": () => setDrawer(false),
      "search": openPalette,
      "notifications": () => openNotifications(node),
      "profile": () => openProfile(node),
      "group": () => {
        const closed = new Set(store.prefs.closedGroups);
        const id = node.dataset.group;
        if (closed.has(id)) closed.delete(id);
        else closed.add(id);
        store.setPref("closedGroups", [...closed], { silent: true });
        node.setAttribute("aria-expanded", String(!closed.has(id)));
        $(`#sb-${id}`).hidden = closed.has(id);
      },
    };
    actions[node.dataset.shell]?.();
  });
  on(app, "click", ".sidebar .sb-link, .sidebar .sb-home", () => setDrawer(false));
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && drawerOpen) {
      setDrawer(false);
      $(".menu-btn")?.focus();
    }
  });
  for (const query of [RAIL, MOBILE]) {
    query.addEventListener("change", () => {
      setDrawer(false);
      renderShell();
    });
  }
}

const NARROW_SECTION_NAMES = { admins: "Administrators & Roles" };

export function renderShell(section = activeSection) {
  activeSection = section;
  const collapsed = isCollapsed();
  const me = store.admin();
  const role = store.role();
  const shell = $(".shell");
  shell.dataset.collapsed = String(collapsed);

  const sidebar = $(".sidebar");
  const scroll = $(".sb-nav", sidebar)?.scrollTop ?? 0;
  const focused = sidebar.contains(document.activeElement) ? document.activeElement.getAttribute("href") ?? document.activeElement.dataset.group : null;
  const closed = new Set(store.prefs.closedGroups);

  setHtml(sidebar, html`
    <div class="sb-brand"><a class="sb-home" href="#/overview" ${collapsed ? raw('data-tip="Folio CRM, Platform Admin" data-tip-side="right"') : ""} aria-label="Folio CRM Platform Admin, overview">
      <span class="logo-tile" aria-hidden="true"><span class="logo-mark"></span></span>
      <span class="sb-name"><strong>Folio CRM</strong><span>${icon("shield")}Platform Admin</span></span></a></div>
    <nav class="sb-nav" aria-label="Main">${NAV.map((group) => {
      const holdsActive = group.items.some((i) => i.id === section);
      const open = !closed.has(group.id) || holdsActive;
      return html`<div class="sb-group">
        <button type="button" class="sb-heading" data-shell="group" data-group="${group.id}" aria-expanded="${open}" aria-controls="sb-${group.id}">${group.label}${icon("chevron-down")}</button>
        <ul class="sb-items" id="sb-${group.id}" ${open ? "" : raw("hidden")}>${group.items.map((item) => {
          const count = item.count?.();
          return html`<li><a class="sb-link" href="#/${item.id}" ${item.id === section ? raw('aria-current="page"') : ""} data-tip="${NARROW_SECTION_NAMES[item.id] ?? item.label}" data-tip-when="collapsed" data-tip-side="right">${icon(item.icon)}<span class="label">${item.label}</span>${count?.value ? html`<span class="sb-count" data-tone="${count.tone}"><span aria-hidden="true">${count.value}</span><span class="sr-only">${count.value} ${count.label}</span></span>` : ""}</a></li>`;
        })}</ul></div>`;
    })}</nav>
    <div class="sb-foot">
      <button type="button" class="sb-profile" data-shell="profile" aria-haspopup="menu" aria-expanded="false" aria-label="${me.name}, ${role.name}" data-tip="${me.name}" data-tip-when="collapsed" data-tip-side="right">${avatar(me.name)}<span class="who"><strong class="truncate">${me.name}</strong><span class="truncate">${store.prefs.previewRole ? `Previewing: ${role.name}` : role.name}</span></span>${icon("chevrons-up-down", "muted")}</button>
      <button type="button" class="sb-toggle" data-shell="collapse" aria-pressed="${collapsed}" data-tip="Expand sidebar  [" data-tip-when="collapsed" data-tip-side="right" aria-label="${collapsed ? "Expand sidebar" : "Collapse sidebar"}">${icon(collapsed ? "panel-left-open" : "panel-left-close")}<span class="label">Collapse sidebar</span></button>
    </div>`);
  $(".sb-nav", sidebar).scrollTop = scroll;
  if (focused) (sidebar.querySelector(`[href="${focused}"], [data-group="${focused}"]`) ?? null)?.focus({ preventScroll: true });

  renderTopbar();
}

export function renderTopbar(crumbs = renderTopbar.crumbs ?? []) {
  renderTopbar.crumbs = crumbs;
  const status = systemStatus();
  const unread = store.state.notifications.filter((n) => !n.read).length;
  const me = store.admin();
  setHtml($(".topbar"), html`
    <button type="button" class="btn btn-ghost btn-icon menu-btn" data-shell="open-drawer" aria-label="Open navigation" aria-expanded="${drawerOpen}" aria-controls="sidebar">${icon("menu")}</button>
    <nav class="crumbs" aria-label="Breadcrumb"><ol>${crumbs.map(([label, href], i) => html`<li>${i ? icon("chevron-right") : ""}${href && i < crumbs.length - 1 ? html`<a href="${href}">${label}</a>` : html`<span ${i === crumbs.length - 1 ? raw('aria-current="page"') : ""}>${label}</span>`}</li>`)}</ol></nav>
    <button type="button" class="search-trigger" data-shell="search" aria-label="Search the platform">${icon("search")}<span>Search businesses, users, invoices…</span><kbd class="kbd">${/Mac|iPhone|iPad/.test(navigator.platform) ? "⌘ K" : "Ctrl K"}</kbd></button>
    <a class="sys-status" href="#/health" data-tip="${status.label}" aria-label="System status: ${status.label}"><span class="dot" data-tone="${status.tone}"></span><span>${status.short}</span></a>
    <span class="env-tag" data-tip="Actions here affect every business. This prototype uses demo data only.">${icon("lock")}<span>Privileged · Demo</span></span>
    <button type="button" class="btn btn-ghost btn-icon bell" data-shell="notifications" aria-haspopup="dialog" aria-expanded="false" aria-label="Notifications, ${unread} unread">${icon("bell")}${unread ? html`<span class="badge-dot" aria-hidden="true">${unread}</span>` : ""}</button>
    <button type="button" class="top-avatar" data-shell="profile" aria-haspopup="menu" aria-expanded="false" aria-label="Account menu for ${me.name}">${avatar(me.name)}</button>`);
}

function openNotifications(anchor) {
  const list = () => {
    const items = store.state.notifications;
    return html`<div class="panel-head"><h2>Notifications</h2><button type="button" class="btn btn-link small" data-mark-all ${items.some((n) => !n.read) ? "" : raw("disabled")}>Mark all as read</button></div>
      <div>${items.length ? items.map((n) => html`<a class="notif" href="${n.href}" data-id="${n.id}" data-unread="${!n.read}">${html`<span class="icon" data-tone="${n.tone}">${icon(n.icon)}</span>`}<span class="grow"><span class="medium">${n.title}${n.read ? "" : html`<span class="sr-only"> (unread)</span>`}</span><br><span class="small secondary">${n.body}</span><br><span class="xsmall muted">${relative(n.at)}</span></span></a>`) : emptyState({ icon: "bell", title: "No notifications" })}</div>`;
  };
  openPopover(anchor, list(), {
    className: "popover",
    label: "Notifications",
    onMount: (element) => {
      element.addEventListener("click", (event) => {
        if (event.target.closest("[data-mark-all]")) {
          closeMenu();
          store.update((state) => {
            for (const n of state.notifications) n.read = true;
          });
          toast("All notifications marked as read");
          return;
        }
        const link = event.target.closest("[data-id]");
        if (!link) return;
        closeMenu();
        store.update((state) => {
          state.notifications.find((n) => n.id === link.dataset.id).read = true;
        });
      });
    },
  });
}

function openProfile(anchor) {
  const me = store.admin();
  openMenu(anchor, [
    { label: "My profile", icon: "circle-user", href: "#/account" },
    { label: "Account settings", icon: "user-cog", href: "#/account/preferences" },
    { label: "Keyboard shortcuts", icon: "keyboard", onSelect: openShortcuts },
    { label: "Prototype controls", icon: "sliders-horizontal", onSelect: openPrototypeControls },
    "separator",
    { label: "Sign out", icon: "log-out", onSelect: signOut },
  ], { label: "Account", header: html`<div class="medium">${me.name}</div><div class="xsmall muted">${me.email}</div><div class="xsmall muted">${roleById(adminById(me.id).roleId).name}</div>` });
}

export function signOut() {
  store.setPref("signedIn", false, { silent: true });
  location.href = "pages/login.html?signedout=1";
}

/** Keeps the group containing the current page visible after navigation. */
export const scrollActiveIntoView = () => $$('.sb-link[aria-current="page"]').at(0)?.scrollIntoView({ block: "nearest" });
