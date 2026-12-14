// Validation at the two boundaries: the registry (authored by developers) and anything read back from storage
// (preferences, workspace overrides), which is untrusted input.
(function (root) {
  "use strict";
  const FolioNav = (root.FolioNav = root.FolioNav || {});
  const TYPES = ["link", "submenu", "action", "divider"];
  const LABEL_MAX = 40;

  function validateRegistry(registry, groups, hasIcon) {
    const errors = [];
    const byId = new Map();
    const paths = new Set();
    const groupIds = new Set(groups.map((g) => g.id));
    for (const item of registry) {
      if (byId.has(item.id)) errors.push(`duplicate id: ${item.id}`);
      byId.set(item.id, item);
    }
    for (const item of registry) {
      if (!TYPES.includes(item.type)) errors.push(`${item.id}: unknown type ${item.type}`);
      if (!groupIds.has(item.groupId)) errors.push(`${item.id}: unknown group ${item.groupId}`);
      if (item.icon && !hasIcon(item.icon)) errors.push(`${item.id}: icon not allowlisted: ${item.icon}`);
      if (item.type === "link" && !item.path) errors.push(`${item.id}: a link needs a path`);
      if (item.path) {
        if (paths.has(item.path)) errors.push(`duplicate path: ${item.path}`);
        paths.add(item.path);
      }
      let depth = 1;
      const seen = new Set([item.id]);
      for (let at = item; at.parentId; depth++) {
        const parent = byId.get(at.parentId);
        if (!parent) { errors.push(`${item.id}: missing parent ${at.parentId}`); break; }
        if (seen.has(parent.id)) { errors.push(`${item.id}: parent cycle`); break; }
        if (parent.groupId !== item.groupId) errors.push(`${item.id}: parent is in another group`);
        seen.add(parent.id);
        at = parent;
      }
      if (depth > FolioNav.tree.MAX_DEPTH) errors.push(`${item.id}: nested deeper than ${FolioNav.tree.MAX_DEPTH} levels`);
    }
    return errors;
  }

  const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
  const cleanLabel = (v) => (typeof v === "string" && v.trim() ? v.trim().slice(0, LABEL_MAX) : null);
  const stringList = (v, max = 500) => (Array.isArray(v) ? [...new Set(v.filter((x) => typeof x === "string"))].slice(0, max) : []);

  /**
   * Keeps only what a workspace may change: labels, order, group and visibility of known items. Paths,
   * permissions, modules and flags cannot be expressed, so an override can never widen access.
   */
  function sanitizeOverrides(raw, registry, groups) {
    const out = { groups: {}, items: {} };
    if (!isObject(raw)) return out;
    const movable = new Set(groups.filter((g) => g.region === "scroll").map((g) => g.id));
    const items = new Map(registry.map((i) => [i.id, i]));
    for (const group of groups) {
      const patch = isObject(raw.groups) && Object.hasOwn(raw.groups, group.id) ? raw.groups[group.id] : null;
      if (!isObject(patch) || !movable.has(group.id)) continue;
      const clean = {};
      if (cleanLabel(patch.label)) clean.label = cleanLabel(patch.label);
      if (Number.isFinite(patch.order)) clean.order = patch.order;
      if (Object.keys(clean).length) out.groups[group.id] = clean;
    }
    for (const [id, patch] of Object.entries(isObject(raw.items) ? raw.items : {})) {
      const item = items.get(id);
      if (!item || item.customizable === false || !isObject(patch)) continue;
      const clean = {};
      if (cleanLabel(patch.label)) clean.label = cleanLabel(patch.label);
      if (Number.isFinite(patch.order)) clean.order = patch.order;
      if (!item.parentId && movable.has(patch.groupId) && movable.has(item.groupId)) clean.groupId = patch.groupId;
      if (patch.hidden === true && !item.essential) clean.hidden = true;
      if (Object.keys(clean).length) out.items[id] = clean;
    }
    return out;
  }

  function defaultPrefs() {
    return { favorites: [], hidden: [], collapsedGroups: [], expanded: [], density: "comfortable", sidebarCollapsed: false, recents: [] };
  }

  function sanitizePrefs(raw) {
    const base = defaultPrefs();
    if (!isObject(raw)) return base;
    return {
      favorites: stringList(raw.favorites),
      hidden: stringList(raw.hidden),
      collapsedGroups: stringList(raw.collapsedGroups),
      expanded: stringList(raw.expanded),
      density: raw.density === "compact" ? "compact" : "comfortable",
      sidebarCollapsed: raw.sidebarCollapsed === true,
      recents: stringList(raw.recents, 8),
    };
  }

  FolioNav.validator = { LABEL_MAX, validateRegistry, sanitizeOverrides, sanitizePrefs, defaultPrefs };
})(globalThis);
