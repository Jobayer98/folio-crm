// Composition root: holds state, asks the resolver, hands the result to the renderers and reacts to input.
(function () {
  "use strict";
  const F = globalThis.FolioNav;
  const { esc, $, $$, trapTab, focusable } = F.dom;
  const icon = (n, c) => F.icons.icon(n, c);
  const { WORKSPACES, ROLES, PEOPLE, PLANS } = F.mocks;
  const MANAGE_PATH = "/settings/customization/navigation";
  const PREFS_PATH = "/settings/preferences";

  const shell = $("#shell");
  const host = $("#sb-host");
  const view = $("#view");
  const content = $("#content");
  const simEl = $("#sim");
  const phone = matchMedia("(max-width: 60rem)");
  const embedded = new URLSearchParams(location.search).has("embed");

  const S = {
    sim: F.store.loadSim(),
    path: "",
    reveal: new Set(),
    loading: false,
    token: 0,
    drawer: false,
    simOpen: false,
    note: "",
    manage: null,
    model: null,
    context: null,
    prefs: null,
    registry: [],
    groups: [],
  };

  /* ---------- Resolve ---------- */
  const ws = () => S.sim.workspaces[S.sim.workspace];
  const person = () => PEOPLE[ws().role];

  function contextFor(roleKey, permissions) {
    const mock = WORKSPACES[S.sim.workspace];
    return F.resolver.createContext({
      workspace: mock,
      plan: PLANS[ws().plan],
      role: { key: roleKey, ...ROLES[roleKey] },
      permissions: permissions ?? (roleKey === "custom" ? ws().customPermissions : undefined),
      flags: ws().flags,
      roleAdjustments: permissions ? {} : mock.roleAdjustments,
    });
  }

  function compute() {
    S.registry = S.sim.stress ? [...F.registry, ...F.stress.registry] : F.registry;
    S.groups = S.sim.stress ? [...F.groups, ...F.stress.groups] : F.groups;
    S.context = contextFor(ws().role);
    S.prefs = F.store.loadPrefs(S.sim.workspace, person().id);
    S.model = F.resolver.resolve({
      registry: S.registry, groups: S.groups, context: S.context,
      overrides: F.store.loadOverrides(S.sim.workspace), prefs: S.prefs,
    });
  }

  function savePrefs(change) {
    change(S.prefs);
    F.store.savePrefs(S.sim.workspace, person().id, S.prefs);
  }

  const roots = () => [...S.model.groups.flatMap((g) => g.items), ...S.model.footer];
  const located = (path) => F.tree.findByPath(roots(), path);
  const landing = () => {
    if (S.model.accessible.has("/dashboard")) return "/dashboard";
    let first = "";
    F.tree.walk(roots(), (n) => { if (!first && n.path && !n.disabled) first = n.path; });
    return first || PREFS_PATH;
  };

  function info(roleKey = ws().role) {
    const mock = WORKSPACES[S.sim.workspace];
    return {
      workspace: mock,
      planLabel: PLANS[ws().plan].label,
      roleLabel: ROLES[roleKey].label,
      person: PEOPLE[roleKey],
      canCreate: allowedCreates(contextFor(roleKey)).length > 0,
      landing: S.model ? landing() : "",
    };
  }
  const allowedCreates = (context) => F.createActions.filter((a) => !F.resolver.denial(a, context));

  /* ---------- Sidebar ---------- */
  const collapsed = () => S.prefs.sidebarCollapsed && !phone.matches;

  function viewState() {
    const found = located(S.path);
    return {
      collapsed: collapsed(),
      density: S.prefs.density,
      currentPath: S.path,
      trail: new Set(found ? found.trail.map((n) => n.id) : []),
      idPrefix: "sb-",
      isGroupOpen: (id) => S.reveal.has(`g:${id}`) || !S.prefs.collapsedGroups.includes(id),
      isItemOpen: (id) => S.reveal.has(id) || S.prefs.expanded.includes(id),
    };
  }

  const status = () => (S.loading ? "loading" : S.sim.sidebarState);

  function renderSidebar() {
    const scroll = $(".sb-scroll", host);
    const top = scroll?.scrollTop || 0;
    const focused = host.contains(document.activeElement) ? document.activeElement : null;
    const keep = focused && (focused.dataset.key ? `[data-key="${focused.dataset.key}"]` : focused.dataset.group ? `[data-group="${focused.dataset.group}"]` : focused.dataset.act ? `[data-act="${focused.dataset.act}"]` : null);

    F.overlays.close();
    F.overlays.hideTip();
    shell.dataset.collapsed = String(collapsed());
    host.innerHTML = F.sidebar.render({ model: S.model, info: info(), view: viewState(), status: status() });
    const next = $(".sb-scroll", host);
    next.style.scrollBehavior = "auto";
    next.scrollTop = top;
    next.style.scrollBehavior = "";
    next.addEventListener("scroll", () => next.classList.toggle("is-scrolled", next.scrollTop > 2), { passive: true });
    next.classList.toggle("is-scrolled", next.scrollTop > 2);
    if (keep) $(keep, host)?.focus({ preventScroll: true });
  }

  /** Marks the current page without rebuilding, so open sections keep their animation and scroll. */
  function syncActive() {
    const v = viewState();
    $$(".sb-item[data-id]", host).forEach((el) => {
      const node = S.model.visible.get(el.dataset.id);
      if (!node) return;
      if (node.path && node.path === S.path) el.setAttribute("aria-current", "page");
      else el.removeAttribute("aria-current");
      if (v.trail.has(node.id)) el.dataset.trail = "true";
      else delete el.dataset.trail;
      if (el.hasAttribute("data-submenu")) setFold(el, v.isItemOpen(node.id));
    });
    $$("[data-group]", host).forEach((el) => setFold(el, v.isGroupOpen(el.dataset.group)));
    revealActive();
  }

  function revealActive() {
    const scroll = $(".sb-scroll", host);
    const active = $('.sb-scroll [aria-current="page"]', host);
    if (!scroll || !active) return;
    requestAnimationFrame(() => setTimeout(() => {
      const a = active.getBoundingClientRect();
      const s = scroll.getBoundingClientRect();
      if (a.height && (a.top < s.top || a.bottom > s.bottom)) active.scrollIntoView({ block: "nearest" });
    }, 220));
  }

  function setFold(button, open) {
    button.setAttribute("aria-expanded", String(open));
    document.getElementById(button.getAttribute("aria-controls"))?.parentElement.classList.toggle("is-open", open);
  }

  function toggleGroup(button) {
    const id = button.dataset.group;
    const open = button.getAttribute("aria-expanded") !== "true";
    S.reveal.delete(`g:${id}`);
    savePrefs((p) => { p.collapsedGroups = open ? p.collapsedGroups.filter((x) => x !== id) : [...p.collapsedGroups, id]; });
    setFold(button, open);
  }

  function toggleItem(button) {
    const id = button.dataset.id;
    const open = button.getAttribute("aria-expanded") !== "true";
    S.reveal.delete(id);
    savePrefs((p) => { p.expanded = open ? [...p.expanded, id] : p.expanded.filter((x) => x !== id); });
    setFold(button, open);
  }

  /* ---------- Menus ---------- */
  const menuItem = ({ value, label, glyph, href, sub, current, checked, disabled }) => {
    const body = `${glyph ? icon(glyph) : ""}<span class="grow">${esc(label)}${sub ? `<span class="sub">${esc(sub)}</span>` : ""}</span>${checked ? icon("check") : ""}`;
    const attrs = `class="float-item" role="menuitem"${current ? ' aria-current="page"' : ""}${disabled ? ' aria-disabled="true"' : ""}`;
    if (href && !disabled) return `<a ${attrs} href="${esc(href)}">${body}</a>`;
    return `<button type="button" ${attrs} data-value="${esc(value ?? "")}">${body}</button>`;
  };

  function flyoutHtml(node) {
    const list = (nodes) => nodes.map((c) => {
      if (c.type === "divider") return `<div class="float-sep" role="separator"></div>`;
      if (c.type === "submenu") return `<div class="float-title">${esc(c.label)}</div><div class="float-nest">${list(c.children)}</div>`;
      return menuItem({ label: c.label, href: `#${c.path}`, current: c.path === S.path, disabled: c.disabled });
    }).join("");
    return `<div class="float-title">${esc(node.label)}</div>${list(node.children)}`;
  }

  function openFlyout(button, { hover = false } = {}) {
    const node = S.model.visible.get(button.dataset.id);
    if (!node) return;
    F.overlays.open({ anchor: button, html: flyoutHtml(node), side: "right", label: node.label, focus: !hover, hover });
  }

  function itemMenu(id, scope, anchor, point) {
    const node = S.model.visible.get(id);
    if (!node || node.type !== "link" || node.disabled) return;
    const pinned = S.prefs.favorites.includes(id);
    const index = S.model.favorites.findIndex((f) => f.id === id);
    const rows = [
      node.canPin && menuItem({ value: pinned ? "unpin" : "pin", label: pinned ? "Unpin from favorites" : "Pin to favorites", glyph: pinned ? "pin-off" : "pin" }),
      scope === "fav" && index > 0 && menuItem({ value: "up", label: "Move up", glyph: "arrow-up" }),
      scope === "fav" && index < S.model.favorites.length - 1 && menuItem({ value: "down", label: "Move down", glyph: "arrow-down" }),
      node.canHide && menuItem({ value: "hide", label: "Hide from my sidebar", glyph: "eye-off" }),
      menuItem({ value: "copy", label: "Copy link", glyph: "link" }),
      S.model.accessible.has(MANAGE_PATH) && `<div class="float-sep"></div>${menuItem({ label: "Customize navigation", glyph: "sliders-horizontal", href: `#${MANAGE_PATH}` })}`,
    ].filter(Boolean).join("");
    F.overlays.open({
      anchor, point, html: rows, label: `Options for ${node.label}`,
      onSelect: (hit) => {
        const action = hit.dataset.value;
        if (action === "copy") {
          navigator.clipboard?.writeText(`${location.href.split("#")[0]}#${node.path}`).then(() => F.overlays.toast("Link copied."), () => F.overlays.toast("The browser did not allow copying."));
          return;
        }
        prefAction(action === "up" ? "fav-up" : action === "down" ? "fav-down" : action, id);
        ($(`[data-key="${scope}:${id}"]`, host) || $(`[data-key$=":${id}"]`, host))?.focus();
      },
    });
  }

  function prefAction(action, id) {
    const label = S.model.visible.get(id)?.label ?? S.model.excluded.get(id)?.item.label;
    if (action === "reset") {
      F.store.resetPrefs(S.sim.workspace, person().id);
      F.overlays.toast("Your sidebar is back to the default.");
    } else savePrefs((p) => {
      if (action === "pin") p.favorites = [...p.favorites.filter((x) => x !== id), id];
      if (action === "unpin") p.favorites = p.favorites.filter((x) => x !== id);
      if (action === "hide") p.hidden = [...p.hidden, id];
      if (action === "show") p.hidden = p.hidden.filter((x) => x !== id);
      if (action === "density") p.density = id;
      if (action === "fav-up" || action === "fav-down") {
        // Swap with the neighbour the user can see; pins they cannot see keep their place.
        const seen = S.model.favorites.map((f) => f.id);
        const other = seen[seen.indexOf(id) + (action === "fav-up" ? -1 : 1)];
        if (!other) return;
        const a = p.favorites.indexOf(id);
        const b = p.favorites.indexOf(other);
        [p.favorites[a], p.favorites[b]] = [p.favorites[b], p.favorites[a]];
      }
    });
    if (action === "hide") F.overlays.toast(`${label} is hidden. Show it again in My preferences.`);
    compute();
    renderSidebar();
    if (S.path === PREFS_PATH) renderPage();
  }

  function workspaceMenu(anchor) {
    const html = `<div class="float-title">Your workspaces</div>${Object.entries(WORKSPACES).map(([id, w]) =>
      menuItem({ value: id, label: w.name, sub: `${ROLES[S.sim.workspaces[id].role].label}, ${PLANS[S.sim.workspaces[id].plan].label}`, checked: id === S.sim.workspace })).join("")}`;
    F.overlays.open({ anchor, html, label: "Workspaces", onSelect: (hit) => switchWorkspace(hit.dataset.value) });
  }

  function createMenu(anchor) {
    const list = allowedCreates(S.context);
    F.overlays.open({
      anchor, label: "Quick create",
      html: `<div class="float-title">Create</div>${list.map((a) => menuItem({ value: a.id, label: a.label, glyph: a.icon })).join("")}`,
      onSelect: (hit) => F.overlays.toast(`The new ${list.find((a) => a.id === hit.dataset.value).label.toLowerCase()} form would open here.`),
    });
  }

  function profileMenu(anchor) {
    const dark = document.documentElement.dataset.theme === "dark";
    F.overlays.open({
      anchor, label: "Account",
      html: `<div class="float-title">${esc(person().email)}</div>${menuItem({ label: "My preferences", glyph: "sliders-horizontal", href: `#${PREFS_PATH}` })}${menuItem({ value: "theme", label: dark ? "Light theme" : "Dark theme", glyph: dark ? "sun" : "moon" })}<div class="float-sep"></div>${menuItem({ value: "signout", label: "Sign out", glyph: "log-out" })}`,
      onSelect: (hit) => (hit.dataset.value === "theme" ? toggleTheme() : F.overlays.toast("Signing out is not part of this prototype.")),
    });
  }

  function openPalette() {
    if (F.palette.isOpen || S.loading || S.sim.sidebarState !== "ready") return;
    closeDrawer(); // focus goes to the menu button, where it returns when search closes
    F.palette.open({ entries: F.search.searchEntries(S.model), recents: S.prefs.recents, onChoose: (entry) => go(entry.path, true) });
  }

  /* ---------- Page, header, router ---------- */
  function renderCrumbs() {
    const found = located(S.path);
    const item = found?.node ?? S.model.accessible.get(S.path);
    const steps = [{ label: WORKSPACES[S.sim.workspace].name, href: `#${landing()}` }];
    if (found) {
      const group = S.model.groups.find((g) => g.id === (found.trail[0] ?? found.node).groupId);
      if (group) steps.push({ label: group.label });
      steps.push(...found.trail.map((n) => ({ label: n.label })));
    }
    steps.push({ label: item?.label ?? "Not available", current: true });
    $("#crumbs").innerHTML = S.loading ? "" : steps.map((s, i) => `<li>${i ? icon("chevron-right") : ""}${s.current ? `<span aria-current="page">${esc(s.label)}</span>` : s.href ? `<a href="${esc(s.href)}">${esc(s.label)}</a>` : `<span>${esc(s.label)}</span>`}</li>`).join("");
    document.title = `${item?.label ?? "Not available"} · Folio prototype`;
  }

  function renderPage() {
    S.manage?.destroy();
    S.manage = null;
    view.onclick = null;
    if (S.loading) { view.innerHTML = F.pages.loading(); return; }
    const item = S.model.accessible.get(S.path);
    if (!item) {
      const known = S.registry.find((i) => i.path === S.path);
      const why = known && S.model.excluded.get(known.id);
      const detail = why && { plan: "Your plan does not include it.", module: "This workspace does not use that module.", permission: "Your role does not allow it.", flag: "The feature is switched off.", parent: "Your role does not allow it." }[why.stage];
      view.innerHTML = F.pages.blocked(known ? "denied" : "missing", known?.label ?? "", info(), detail);
    } else if (item.page === "manage") {
      view.innerHTML = `<div id="manage"></div>`;
      mountManage($("#manage"));
    } else if (S.path === PREFS_PATH) {
      view.innerHTML = F.pages.preferences({ model: S.model, prefs: S.prefs });
    } else {
      view.innerHTML = F.pages.render(item, info());
    }
    view.scrollTop = 0;
  }

  function mountManage(container) {
    const catalog = F.mocks.PERMISSION_AREAS.flatMap(([, list]) => list);
    S.manage = F.manage.mount(container, {
      registry: S.registry,
      groups: S.groups,
      saved: F.store.loadOverrides(S.sim.workspace),
      fullContext: contextFor("owner", catalog),
      roles: Object.entries(ROLES).map(([k, r]) => [k, r.label]),
      previewRole: ws().role,
      previewContext: (role) => contextFor(role),
      previewInfo: (role) => info(role),
      onSave: (overrides) => {
        F.store.saveOverrides(S.sim.workspace, overrides);
        compute();
        renderSidebar();
        renderCrumbs();
        renderSim();
      },
    });
  }

  /** Runs `proceed` at once, or after the user agrees to drop unsaved navigation edits. */
  function guard(proceed, cancel) {
    if (!S.manage?.isDirty()) return proceed();
    F.overlays.confirm({
      title: "Discard unsaved changes?",
      body: "Your navigation changes are not saved yet. Leaving now loses them.",
      confirmLabel: "Discard changes",
      cancelLabel: "Keep editing",
      onConfirm: () => { S.manage.destroy(); S.manage = null; proceed(); },
      onCancel: cancel,
    });
  }

  function go(path, focusPage = false) {
    if (path === S.path) { if (focusPage) focusHeading(); return; }
    S.focusNext = focusPage;
    location.hash = path;
  }
  const focusHeading = () => $("h1", view)?.focus({ preventScroll: true });

  function route() {
    const path = location.hash.slice(1);
    if (!path) { history.replaceState(null, "", `#${landing()}`); return route(); }
    if (path === S.path) return;
    if (S.manage?.isDirty()) {
      history.replaceState(null, "", `#${S.path}`);
      guard(() => go(path));
      return;
    }
    S.path = path;
    const found = located(path);
    S.reveal = new Set(found ? [...found.trail.map((n) => n.id), `g:${(found.trail[0] ?? found.node).groupId}`] : []);
    const node = found?.node;
    if (node) savePrefs((p) => { p.recents = [node.id, ...p.recents.filter((x) => x !== node.id)].slice(0, 8); });
    F.overlays.close();
    if (S.drawer) closeDrawer();
    syncActive();
    renderCrumbs();
    renderSim();
    const token = ++S.token;
    const show = () => {
      if (token !== S.token) return;
      $$('[aria-busy="true"].sb-item', host).forEach((el) => el.removeAttribute("aria-busy"));
      renderPage();
      if (S.focusNext) focusHeading();
      S.focusNext = false;
    };
    if (S.sim.slow && node) {
      $(`.sb-scroll [data-id="${node.id}"], .sb-foot [data-id="${node.id}"]`, host)?.setAttribute("aria-busy", "true");
      view.innerHTML = F.pages.loading();
      setTimeout(show, 900);
    } else show();
  }

  /** Everything again, after the context changed. */
  function refresh() {
    compute();
    renderSidebar();
    renderCrumbs();
    renderPage();
    renderSim();
    revealActive();
  }

  function switchWorkspace(id) {
    if (id === S.sim.workspace) return;
    guard(() => {
      S.sim.workspace = id;
      F.store.saveSim(S.sim);
      S.loading = true;
      const token = ++S.token;
      compute();
      // Show the new workspace's frame at once with skeletons: never the previous workspace's menu.
      renderSidebar();
      renderCrumbs();
      renderPage();
      renderSim();
      setTimeout(() => {
        if (token !== S.token) return;
        S.loading = false;
        compute();
        const path = landing();
        history.replaceState(null, "", `#${path}`);
        S.path = path;
        S.reveal = new Set();
        refresh();
        F.overlays.toast(`Now in ${WORKSPACES[id].name}.`);
      }, 500);
    }, renderSim);
  }

  /* ---------- Theme, drawer ---------- */
  function applyTheme() {
    const theme = S.sim.theme ?? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
    document.documentElement.dataset.theme = theme;
    const button = $("#theme");
    button.innerHTML = icon(theme === "dark" ? "sun" : "moon");
    button.setAttribute("aria-label", theme === "dark" ? "Switch to light theme" : "Switch to dark theme");
  }
  function toggleTheme() {
    S.sim.theme = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    F.store.saveSim(S.sim);
    applyTheme();
  }

  function openDrawer() {
    S.drawer = true;
    shell.classList.add("drawer-open");
    content.inert = true;
    $("[data-act=close-drawer]", host)?.focus();
    // The drawer is visible on the next frame, so focus again once it can take it.
    setTimeout(() => S.drawer && $("[data-act=close-drawer]", host)?.focus(), 30);
  }
  function closeDrawer(restore = true) {
    if (!S.drawer) return;
    S.drawer = false;
    shell.classList.remove("drawer-open");
    content.inert = false;
    F.overlays.close();
    if (restore) $("#menu-toggle").focus();
  }

  function toggleCollapse() {
    if (phone.matches) return;
    shell.classList.add("is-animated");
    savePrefs((p) => { p.sidebarCollapsed = !p.sidebarCollapsed; });
    compute();
    renderSidebar();
    $("[data-act=collapse]", host)?.focus({ preventScroll: true });
  }

  /* ---------- Simulator ---------- */
  function renderSim() {
    simEl.hidden = !S.simOpen;
    shell.classList.toggle("has-sim", S.simOpen);
    $("#sim-toggle").setAttribute("aria-expanded", String(S.simOpen));
    if (!S.simOpen) return;
    const top = $(".sim-body", simEl)?.scrollTop || 0;
    // Keyed by name: the set of sections differs between roles.
    const openDetails = new Map($$("details", simEl).map((d) => [d.dataset.name, d.open]));
    const focused = simEl.contains(document.activeElement) ? document.activeElement : null;
    const keep = focused && (focused.id ? `#${focused.id}` : ["data-flag", "data-state", "data-sim-toggle", "data-scenario", "data-perm"].filter((a) => focused.hasAttribute(a)).map((a) => `[${a}="${focused.getAttribute(a)}"]`)[0]);
    simEl.innerHTML = F.simulator.render({ sim: S.sim, context: S.context, model: S.model, note: S.note });
    $$("details", simEl).forEach((d) => { if (openDetails.has(d.dataset.name)) d.open = openDetails.get(d.dataset.name); });
    $(".sim-body", simEl).scrollTop = top;
    if (keep) $(keep, simEl)?.focus({ preventScroll: true });
  }

  function change(mutate) {
    guard(() => {
      mutate();
      S.note = "";
      F.store.saveSim(S.sim);
      refresh();
    }, renderSim);
  }

  function runScenario(index) {
    const s = F.simulator.SCENARIOS[index];
    guard(() => {
      const theme = S.sim.theme;
      F.store.resetAll();
      S.sim = F.store.defaultSim();
      S.sim.theme = theme;
      S.sim.workspace = s.workspace || "folio";
      const state = ws();
      state.role = s.role || state.role;
      state.plan = s.plan || state.plan;
      Object.assign(state.flags, s.flags);
      F.store.saveSim(S.sim);
      if (s.prefs) F.store.savePrefs(S.sim.workspace, person().id, F.validator.sanitizePrefs(s.prefs));
      if (s.overrides) F.store.saveOverrides(S.sim.workspace, s.overrides);
      S.note = s.look;
      compute();
      const path = s.path || landing();
      if (s.reload) {
        sessionStorage.setItem("folio.nav.note", s.look);
        history.replaceState(null, "", `#${path}`);
        location.reload();
        return;
      }
      S.path = path;
      history.replaceState(null, "", `#${path}`);
      const found = located(path);
      S.reveal = new Set(found ? found.trail.map((n) => n.id) : []);
      refresh();
      if (s.draft) S.manage?.edit(s.draft);
      if (s.flyout) requestAnimationFrame(() => { const b = $(`.sb-scroll [data-id="${s.flyout}"]`, host); b?.scrollIntoView({ block: "center", behavior: "instant" }); setTimeout(() => b && openFlyout(b), 250); });
      if (s.phone) openPhone();
    });
  }

  function openPhone() {
    const el = document.createElement("div");
    el.className = "dialog-scrim";
    el.innerHTML = `<div class="dialog" role="dialog" aria-modal="true" aria-label="Phone preview" style="width:auto"><div class="dialog-head"><h2>Phone, 390 px wide</h2><button type="button" class="sb-iconbtn" data-x aria-label="Close preview">${icon("x")}</button></div>
<div class="dialog-body"><iframe title="The prototype at phone width" src="${location.pathname}?embed=1#/dashboard" style="width:390px;max-width:100%;height:min(44rem,70dvh);border:1px solid var(--line);border-radius:var(--r-surface)"></iframe></div></div>`;
    document.body.append(el);
    const done = () => { el.remove(); $("#sim-toggle").focus(); };
    el.addEventListener("click", (e) => { if (e.target === el || e.target.closest("[data-x]")) done(); });
    el.addEventListener("keydown", (e) => { if (e.key === "Escape") done(); });
    $("[data-x]", el).focus();
  }

  simEl.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.hasAttribute("data-sim-close")) { S.simOpen = false; renderSim(); $("#sim-toggle").focus(); }
    else if (b.dataset.flag) change(() => { ws().flags[b.dataset.flag] = !ws().flags[b.dataset.flag]; });
    else if (b.dataset.state) change(() => { S.sim.sidebarState = b.dataset.state; });
    else if (b.dataset.simToggle) change(() => { S.sim[b.dataset.simToggle] = !S.sim[b.dataset.simToggle]; });
    else if (b.dataset.scenario) runScenario(Number(b.dataset.scenario));
    else if (b.hasAttribute("data-sim-reset")) guard(() => { F.store.resetAll(); S.sim = F.store.defaultSim(); S.note = ""; applyTheme(); refresh(); F.overlays.toast("Demo data reset."); });
  });
  simEl.addEventListener("change", (e) => {
    const t = e.target;
    if (t.dataset.sim === "workspace") switchWorkspace(t.value);
    else if (t.dataset.sim === "role") change(() => { ws().role = t.value; });
    else if (t.dataset.sim === "plan") change(() => { ws().plan = t.value; });
    else if (t.dataset.perm) change(() => {
      const list = ws().customPermissions;
      ws().customPermissions = t.checked ? [...list, t.dataset.perm] : list.filter((p) => p !== t.dataset.perm);
    });
  });

  /* ---------- Sidebar events ---------- */
  host.addEventListener("click", (e) => {
    const t = e.target.closest("button, a");
    if (!t || !host.contains(t)) return;
    const act = t.dataset.act;
    if (act === "collapse") toggleCollapse();
    else if (act === "close-drawer") closeDrawer();
    else if (act === "workspaces") workspaceMenu(t);
    else if (act === "search") openPalette();
    else if (act === "create") createMenu(t);
    else if (act === "profile") profileMenu(t);
    else if (act === "retry") change(() => { S.sim.sidebarState = "ready"; });
    else if (t.dataset.group !== undefined) toggleGroup(t);
    else if (t.hasAttribute("data-submenu")) {
      if (!collapsed()) toggleItem(t);
      // Hovering already opened it: a click moves the keyboard in rather than closing it.
      else if (F.overlays.anchor === t) { F.overlays.keepOpen(); $(".float-item", F.overlays.element)?.focus(); }
      else openFlyout(t);
    }
    else if (t.hasAttribute("data-flyout")) openFlyout(t);
    else if (t.dataset.more) { e.preventDefault(); itemMenu(t.dataset.more, t.dataset.scope, t); }
    else if (t.hasAttribute("href") && S.drawer) closeDrawer();
  });

  // Touch and hold opens the same menu as a right click. Browsers differ on whether they also send
  // `contextmenu` for it, so whichever arrives first wins and the click that follows is swallowed.
  let press = null;
  let swallowClick = false;
  const cancelPress = () => { clearTimeout(press?.timer); press = null; };
  host.addEventListener("pointerdown", (e) => {
    swallowClick = false;
    const row = e.pointerType === "mouse" ? null : e.target.closest(".sb-row");
    const more = row && $("[data-more]", row);
    if (!more) return;
    press = {
      x: e.clientX, y: e.clientY,
      timer: setTimeout(() => {
        swallowClick = true;
        press = null;
        itemMenu(more.dataset.more, more.dataset.scope, $(".sb-item", row));
      }, 500),
    };
  });
  host.addEventListener("pointermove", (e) => { if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 10) cancelPress(); });
  host.addEventListener("pointerup", cancelPress);
  host.addEventListener("pointercancel", cancelPress);
  host.addEventListener("click", (e) => {
    if (!swallowClick) return;
    swallowClick = false;
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);

  host.addEventListener("contextmenu", (e) => {
    const row = e.target.closest(".sb-row");
    const more = row && $("[data-more]", row);
    if (!more) return;
    e.preventDefault();
    if (swallowClick) return;
    if (press) { cancelPress(); swallowClick = true; }
    const fromKeyboard = e.clientX === 0 && e.clientY === 0;
    itemMenu(more.dataset.more, more.dataset.scope, $(".sb-item", row), fromKeyboard ? null : { x: e.clientX, y: e.clientY });
  });

  function tipFor(el) {
    if (el.dataset.reason) return el.dataset.reason;
    const label = $(".sb-label", el);
    if (collapsed()) {
      if (el.hasAttribute("data-submenu") || el.hasAttribute("data-flyout")) return "";
      return el.dataset.label || el.dataset.tip || "";
    }
    if (label && label.scrollWidth > label.clientWidth) return el.dataset.label;
    return "";
  }

  function hint(target, pointer) {
    const el = target.closest(".sb-item, [data-tip]");
    if (!el || !host.contains(el)) return;
    if (collapsed() && pointer && (el.hasAttribute("data-submenu") || el.hasAttribute("data-flyout"))) {
      F.overlays.keepOpen();
      if (F.overlays.anchor !== el) openFlyout(el, { hover: true });
      return;
    }
    const text = tipFor(el);
    if (text) F.overlays.showTip(el, text, "right");
    else F.overlays.hideTip();
  }
  host.addEventListener("pointerover", (e) => { if (e.pointerType !== "touch") hint(e.target, true); });
  host.addEventListener("pointerout", (e) => {
    F.overlays.hideTip();
    const el = e.target.closest("[data-submenu], [data-flyout]");
    if (el && F.overlays.anchor === el && !el.contains(e.relatedTarget)) F.overlays.scheduleClose();
  });
  host.addEventListener("focusin", (e) => { if (e.target.matches(":focus-visible")) hint(e.target, false); });
  host.addEventListener("focusout", () => F.overlays.hideTip());

  // Arrow keys on top of the normal Tab order.
  host.addEventListener("keydown", (e) => {
    const el = e.target.closest(".sb-item, .sb-heading");
    if (S.drawer) {
      if (e.key === "Escape") { closeDrawer(); return; }
      trapTab(e, host);
    }
    if (!el) return;
    const list = focusable($(".sb", host)).filter((x) => x.matches(".sb-item, .sb-heading"));
    const at = list.indexOf(el);
    const move = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: list.length - 1 }[e.key];
    if (move !== undefined) {
      e.preventDefault();
      list[(move + list.length) % list.length]?.focus();
      return;
    }
    const expandable = el.hasAttribute("aria-expanded");
    const open = el.getAttribute("aria-expanded") === "true";
    if (e.key === "ArrowRight" && (expandable || el.hasAttribute("data-flyout"))) {
      e.preventDefault();
      if (el.hasAttribute("data-flyout") || (collapsed() && el.hasAttribute("data-submenu"))) {
        if (F.overlays.anchor === el) F.overlays.close();
        openFlyout(el);
      } else if (!open) el.click();
      else list[at + 1]?.focus();
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      if (expandable && open && !el.hasAttribute("data-flyout") && !collapsed()) el.click();
      else {
        // Out to whatever opened this level: the parent item, or the group heading.
        const owner = el.closest(".sb-fold")?.previousElementSibling;
        (owner?.matches(".sb-heading") ? owner : owner && $(".sb-item", owner))?.focus();
      }
    }
  });

  // Swipe left to dismiss the drawer.
  let swipe = null;
  host.addEventListener("pointerdown", (e) => { swipe = S.drawer ? { x: e.clientX, y: e.clientY } : null; });
  host.addEventListener("pointermove", (e) => {
    if (swipe && e.clientX - swipe.x < -60 && Math.abs(e.clientY - swipe.y) < 50) { swipe = null; closeDrawer(); }
  });
  host.addEventListener("pointercancel", () => { swipe = null; });

  /* ---------- Global events ---------- */
  $("#menu-toggle").addEventListener("click", openDrawer);
  $("#backdrop").addEventListener("click", () => closeDrawer());
  $("#search").addEventListener("click", openPalette);
  $("#theme").addEventListener("click", toggleTheme);
  $("#sim-toggle").addEventListener("click", () => { S.simOpen = !S.simOpen; renderSim(); if (S.simOpen) $("[data-sim-close]", simEl).focus(); });
  $("#skip").addEventListener("click", (e) => { e.preventDefault(); focusHeading(); });

  view.addEventListener("click", (e) => {
    const d = e.target.closest("[data-demo]");
    if (d) F.overlays.toast(d.dataset.demo);
    const p = e.target.closest("[data-pref]");
    if (!p) return;
    const key = `[data-pref="${p.dataset.pref}"]${p.dataset.id ? `[data-id="${p.dataset.id}"]` : ""}`;
    prefAction(p.dataset.pref, p.dataset.id);
    ($(`${key}:not([disabled])`, view) || $("h1", view))?.focus();
  });

  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      F.palette.isOpen ? F.palette.close() : openPalette();
      return;
    }
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName);
    if (e.key === "[" && !typing && !F.palette.isOpen && !e.ctrlKey && !e.metaKey) toggleCollapse();
    if (e.key === "Escape") { F.overlays.hideTip(); if (S.drawer) closeDrawer(); }
  });

  addEventListener("hashchange", route);
  addEventListener("beforeunload", (e) => { if (S.manage?.isDirty()) e.preventDefault(); });
  phone.addEventListener("change", () => { closeDrawer(false); renderSidebar(); });

  /* ---------- Start ---------- */
  const problems = F.validator.validateRegistry([...F.registry, ...F.stress.registry], [...F.groups, ...F.stress.groups], F.icons.has);
  if (problems.length) console.error("Navigation registry is invalid:\n" + problems.join("\n"));

  applyTheme();
  if (embedded) $("#sim-toggle").hidden = true;
  S.note = sessionStorage.getItem("folio.nav.note") || "";
  sessionStorage.removeItem("folio.nav.note");
  S.simOpen = !embedded && (Boolean(S.note) || matchMedia("(min-width: 90rem)").matches);
  compute();
  renderSidebar();
  route();
  renderSim();
})();
