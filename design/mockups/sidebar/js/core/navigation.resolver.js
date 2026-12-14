// Decides what navigation a person sees. Pure: same inputs, same result, no DOM and no storage.
//
// registry → modules/entitlements → permissions → feature flags → workspace customization
//          → user preferences → tree
//
// The first three stages decide access. The last two only rearrange or hide what survived them.
(function (root) {
  "use strict";
  const FolioNav = (root.FolioNav = root.FolioNav || {});

  /** The navigation context of one signed-in person in one workspace. */
  function createContext({ workspace, plan, role, permissions, flags, roleAdjustments = {} }) {
    const entitled = new Set(plan.modules);
    const held = new Set(permissions ?? role.permissions);
    const adjust = roleAdjustments[role.key] || {};
    for (const p of adjust.add || []) held.add(p);
    for (const p of adjust.remove || []) held.delete(p);
    return {
      modules: new Set(workspace.modules.filter((m) => entitled.has(m))),
      entitled,
      installed: new Set(workspace.modules),
      permissions: held,
      flags: { ...flags },
    };
  }

  /** Why the context may not use an item (or create action), or null when it may. */
  function denial(item, context) {
    const missingModule = (item.requiredModules || []).find((m) => !context.modules.has(m));
    if (missingModule) {
      return { stage: context.entitled.has(missingModule) ? "module" : "plan", detail: missingModule };
    }
    const wanted = item.permissions || [];
    if (wanted.length) {
      const has = (p) => context.permissions.has(p);
      const ok = item.permissionMode === "any" ? wanted.some(has) : wanted.every(has);
      if (!ok) return { stage: "permission", detail: wanted.filter((p) => !has(p)).join(", ") };
    }
    if (item.featureFlag && context.flags[item.featureFlag] !== true) return { stage: "flag", detail: item.featureFlag };
    return null;
  }

  const canHide = (item) => item.customizable !== false && !item.essential;

  /**
   * Returns
   *   groups     non-empty scrolling groups, each with its item tree
   *   footer     item tree of the fixed footer
   *   favorites  the user's pins that are visible to them, in their order
   *   visible    Map id → node shown in the sidebar
   *   accessible Map path → item the person may open (hiding does not revoke access)
   *   excluded   Map id → { item, stage, detail }: why something is missing
   */
  function resolve({ registry, groups, context, overrides, prefs }) {
    const { sanitizeOverrides, sanitizePrefs } = FolioNav.validator;
    const custom = context.flags.customNavigation === false ? { groups: {}, items: {} } : sanitizeOverrides(overrides, registry, groups);
    const mine = sanitizePrefs(prefs);
    const excluded = new Map();
    const exclude = (item, stage, detail = "") => excluded.set(item.id, { item, stage, detail });

    // Access: module and entitlement, permission, flag. A child never outlives its parent.
    const allowed = new Map();
    for (const item of registry) {
      const why = item.hidden ? { stage: "system", detail: "" } : denial(item, context);
      if (why) exclude(item, why.stage, why.detail);
      else allowed.set(item.id, item);
    }
    let pruned = true;
    while (pruned) {
      pruned = false;
      for (const item of allowed.values()) {
        if (item.parentId && !allowed.has(item.parentId)) {
          allowed.delete(item.id);
          exclude(item, "parent", item.parentId);
          pruned = true;
        }
      }
    }

    // Workspace customization.
    const movedTo = (item) => custom.items[item.id]?.groupId;
    const registryById = new Map(registry.map((i) => [i.id, i]));
    const groupOf = (item) => {
      let at = item;
      while (at.parentId) at = registryById.get(at.parentId);
      return movedTo(at) || at.groupId;
    };
    const customized = [...allowed.values()].map((item) => {
      const patch = custom.items[item.id] || {};
      return {
        ...item,
        label: patch.label || item.label,
        systemLabel: item.label,
        order: patch.order ?? item.order,
        groupId: groupOf(item),
        workspaceHidden: patch.hidden === true,
        canHide: canHide(item),
        canPin: item.pinnable !== false && item.type === "link" && !item.disabled,
      };
    });

    const accessible = new Map();
    for (const item of customized) if (item.path) accessible.set(item.path, item);

    // User preferences: a person may hide optional items, never reveal anything.
    const hidden = new Set(mine.hidden);
    const shown = customized.filter((item) => {
      if (item.workspaceHidden) { exclude(item, "workspace"); return false; }
      if (hidden.has(item.id) && item.canHide) { exclude(item, "user"); return false; }
      return true;
    });

    const roots = FolioNav.tree.buildTree(shown, (item, reason) => exclude(item, reason, item.parentId || ""));
    const visible = new Map();
    FolioNav.tree.walk(roots, (node) => visible.set(node.id, node));

    const resolvedGroups = groups
      .map((g) => ({
        ...g,
        label: custom.groups[g.id]?.label || g.label,
        order: custom.groups[g.id]?.order ?? g.order,
        items: roots.filter((n) => n.groupId === g.id),
      }))
      .filter((g) => g.items.length)
      .sort(FolioNav.tree.byOrder);

    return {
      groups: resolvedGroups.filter((g) => g.region === "scroll"),
      footer: resolvedGroups.filter((g) => g.region === "footer").flatMap((g) => g.items),
      favorites: mine.favorites.map((id) => visible.get(id)).filter((n) => n && n.canPin),
      visible,
      accessible,
      // Every permitted item with workspace changes applied, hidden ones included: what an editor works on.
      items: customized,
      excluded,
    };
  }

  FolioNav.resolver = { createContext, denial, canHide, resolve };
})(globalThis);
