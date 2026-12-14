// Sidebar renderer: resolved model + view state → markup. It knows nothing about roles, plans, flags or modules;
// if an item is in the model it is drawn, and what can be done with it is already on the node.
(function (root) {
  "use strict";
  const FolioNav = (root.FolioNav = root.FolioNav || {});
  const { esc } = FolioNav.dom;
  const icon = (name, cls) => FolioNav.icons.icon(name, cls);

  const hasNews = (node) => Boolean(node.badge) || (node.children || []).some(hasNews);

  function badge(node) {
    const b = node.badge;
    if (!b) return "";
    if (b.type === "dot") return `<span class="sb-badge sb-badge-dot"><span class="sr-only">, ${esc(b.value)}</span></span>`;
    if (b.type === "count") return `<span class="sb-badge sb-badge-count"><span class="sr-only">, </span>${esc(b.value)}<span class="sr-only"> new</span></span>`;
    return `<span class="sb-badge sb-badge-label">${esc(b.value)}</span>`;
  }

  /**
   * One row. `view` carries the presentation state: currentPath, trail (Set of ancestor ids), isItemOpen(id),
   * idPrefix, preview (no navigation, no row options). `scope` keeps keys unique between favorites and the tree.
   */
  function item(node, view, scope, iconName) {
    if (node.type === "divider") return `<li class="sb-divider" role="separator"></li>`;
    const key = `${scope}:${node.id}`;
    const glyph = iconName ? icon(iconName) : "";
    const pip = iconName && hasNews(node) ? `<span class="sb-pip"></span>` : "";
    const trail = view.trail.has(node.id) ? ` data-trail="true"` : "";
    const data = `data-key="${esc(key)}" data-id="${esc(node.id)}" data-label="${esc(node.label)}"`;

    if (node.type === "submenu") {
      const open = view.isItemOpen(node.id);
      const sub = `${view.idPrefix}sub-${scope}-${node.id}`;
      return `<li><div class="sb-row"><button type="button" class="sb-item" ${data}${trail} data-submenu aria-expanded="${open}" aria-controls="${esc(sub)}">${glyph}${pip}<span class="sb-label">${esc(node.label)}</span>${badge(node)}${icon("chevron-right", "sb-chev")}</button></div>
<div class="sb-fold${open ? " is-open" : ""}"><ul class="sb-sub" id="${esc(sub)}">${node.children.map((c) => item(c, view, scope)).join("")}</ul></div></li>`;
    }

    const current = node.path === view.currentPath && scope !== "fav" ? ` aria-current="page"` : "";
    const favCurrent = node.path === view.currentPath && scope === "fav" ? ` aria-current="page"` : "";
    const inner = `${glyph}${pip}<span class="sb-label">${esc(node.label)}</span>${badge(node)}`;
    if (node.disabled) {
      return `<li><div class="sb-row"><a class="sb-item" ${data} role="link" aria-disabled="true" tabindex="0" data-reason="${esc(node.disabledReason || "Not available")}">${inner}<span class="sr-only">, unavailable: ${esc(node.disabledReason || "")}</span></a></div></li>`;
    }
    const href = view.preview ? "" : ` href="#${esc(node.path)}"`;
    const more = view.preview ? "" : `<button type="button" class="sb-more" data-more="${esc(node.id)}" data-scope="${scope}" aria-haspopup="menu" aria-expanded="false" aria-label="Options for ${esc(node.label)}">${icon("ellipsis", "ico-sm")}</button>`;
    return `<li><div class="sb-row"><a class="sb-item" ${data}${href}${current}${favCurrent}${trail}${view.preview ? ' tabindex="0"' : ""}>${inner}</a>${more}</div></li>`;
  }

  function group({ id, label }, rows, view) {
    const open = view.isGroupOpen(id);
    const listId = `${view.idPrefix}group-${id}`;
    return `<div class="sb-group">
<button type="button" class="sb-heading" data-group="${esc(id)}" aria-expanded="${open}" aria-controls="${esc(listId)}"><span class="sb-heading-text">${esc(label)}</span>${icon("chevron-right")}</button>
<div class="sb-fold is-group${open ? " is-open" : ""}"><ul id="${esc(listId)}" aria-label="${esc(label)}">${rows}</ul></div></div>`;
  }

  /** A favorite nested under a submenu has no icon of its own; borrow its top ancestor's. */
  function iconFor(node, model) {
    let at = node;
    while (!at.icon && at.parentId) at = model.visible.get(at.parentId);
    return at?.icon || "pin";
  }

  function content(model, view) {
    const favorites = model.favorites.length
      ? group({ id: "favorites", label: "Favorites" }, model.favorites.map((n) => item({ ...n, children: [] }, view, "fav", iconFor(n, model))).join(""), view)
      : "";
    const groups = model.groups.map((g) => group(g, g.items.map((n) => item(n, view, "nav", n.icon)).join(""), view)).join("");
    if (!groups && !favorites) return state("empty");
    return favorites + groups;
  }

  function head(info, view) {
    return `<div class="sb-head">
<div class="sb-brand"><span class="sb-logo"><span class="logo-tile" aria-hidden="true"><span class="logo-mark"></span></span><span>Folio CRM</span></span>
${view.preview ? "" : `<button type="button" class="sb-iconbtn sb-collapse" data-act="collapse" data-tip="${view.collapsed ? "Expand sidebar  [" : "Collapse sidebar  ["}" aria-label="${view.collapsed ? "Expand" : "Collapse"} sidebar" aria-pressed="${view.collapsed}">${icon(view.collapsed ? "panel-left" : "panel-left-close")}</button>
<button type="button" class="sb-iconbtn sb-close" data-act="close-drawer" aria-label="Close navigation">${icon("x")}</button>`}</div>
<button type="button" class="sb-ws" data-act="workspaces" data-tip="${esc(info.workspace.name)}" aria-haspopup="menu" aria-expanded="false"><span class="sb-ws-mark" aria-hidden="true">${esc(info.workspace.initials)}</span><span class="sb-two"><strong>${esc(info.workspace.name)}</strong><span>${esc(info.planLabel)} plan</span></span>${icon("chevrons-up-down", "subtle")}</button>
<div class="sb-tools"><button type="button" class="sb-search" data-act="search" data-tip="Search  Ctrl K" aria-label="Search pages">${icon("search")}<span>Search</span><span class="kbd">Ctrl K</span></button>
<button type="button" class="sb-create" data-act="create" data-tip="Quick create" aria-label="Quick create" aria-haspopup="menu" aria-expanded="false"${info.canCreate ? "" : " hidden"}>${icon("plus")}</button></div></div>`;
  }

  function foot(model, info, view) {
    return `<div class="sb-foot"><ul aria-label="System">${model ? model.footer.map((n) => footerItem(n, view)).join("") : ""}</ul>
<button type="button" class="sb-user" data-act="profile" data-tip="${esc(info.person.name)}" aria-haspopup="menu" aria-expanded="false" aria-label="Account: ${esc(info.person.name)}"><span class="avatar avatar-md" aria-hidden="true">${esc(info.person.initials)}</span><span class="sb-two"><strong>${esc(info.person.name)}</strong><span>${esc(info.roleLabel)}</span></span>${icon("chevrons-up-down", "subtle")}</button></div>`;
  }

  // The footer must not grow, so its submenus always open beside the sidebar.
  function footerItem(node, view) {
    if (node.type !== "submenu") return item(node, view, "foot", node.icon);
    const trail = view.trail.has(node.id) ? ` data-trail="true"` : "";
    return `<li><div class="sb-row"><button type="button" class="sb-item" data-key="foot:${esc(node.id)}" data-id="${esc(node.id)}" data-label="${esc(node.label)}" data-flyout aria-haspopup="true" aria-expanded="false"${trail}>${icon(node.icon)}<span class="sb-label">${esc(node.label)}</span>${icon("chevron-right", "sb-chev")}</button></div></li>`;
  }

  function skeleton() {
    const rows = (n, seed) => Array.from({ length: n }, (_, i) => `<div class="sb-skel-row"><span class="skeleton"></span><span class="skeleton" style="width:${40 + ((i * 29 + seed) % 40)}%"></span></div>`).join("");
    return `<div class="sb-skel" aria-busy="true"><span class="sr-only" role="status">Loading navigation</span>${rows(3, 5)}<span class="skeleton" style="width:30%;margin-top:var(--s-3)"></span>${rows(5, 17)}<span class="skeleton" style="width:35%;margin-top:var(--s-3)"></span>${rows(3, 11)}</div>`;
  }

  function state(kind) {
    if (kind === "error") {
      return `<div class="sb-state" role="alert"><strong>Menu could not be loaded</strong><span>Your pages are safe. Check your connection and try again.</span><button type="button" class="btn btn-secondary btn-sm" data-act="retry">${icon("refresh-cw")}Try again</button></div>`;
    }
    return `<div class="sb-state"><strong>No pages yet</strong><span>Your role does not include any section of this workspace. Ask a workspace owner for access.</span></div>`;
  }

  /** The whole sidebar. `status` is ready | loading | empty | error. */
  function render({ model, info, view, status = "ready" }) {
    const body = status === "loading" ? skeleton() : status === "error" ? state("error") : status === "empty" ? state("empty") : content(model, view);
    return `<nav class="sb" data-density="${view.density}" aria-label="${view.preview ? "Preview navigation" : "Main navigation"}">${head(info, view)}
<div class="sb-scroll">${body}</div>${foot(status === "ready" ? model : null, info, view)}</nav>`;
  }

  FolioNav.sidebar = { render };
})(globalThis);
