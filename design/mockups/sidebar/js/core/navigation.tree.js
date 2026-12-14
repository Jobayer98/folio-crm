// Pure tree helpers over resolved navigation items.
(function (root) {
  "use strict";
  const FolioNav = (root.FolioNav = root.FolioNav || {});
  const MAX_DEPTH = 3;

  const byOrder = (a, b) => a.order - b.order || a.id.localeCompare(b.id);

  /** Drops leading, trailing and doubled dividers, which filtering can leave behind. */
  function trimDividers(nodes) {
    const out = [];
    for (const node of nodes) {
      if (node.type === "divider" && (!out.length || out[out.length - 1].type === "divider")) continue;
      out.push(node);
    }
    while (out.length && out[out.length - 1].type === "divider") out.pop();
    return out;
  }

  /**
   * Turns a flat item list into a forest. An item whose parent is not in the list is left out (never promoted),
   * and so is a submenu with nothing left inside it. `onDrop(item, reason)` hears about both.
   */
  function buildTree(items, onDrop = () => {}) {
    const present = new Set(items.map((i) => i.id));
    const children = new Map();
    for (const item of items) {
      if (item.parentId && !present.has(item.parentId)) {
        onDrop(item, "parent");
        continue;
      }
      const key = item.parentId || "";
      if (!children.has(key)) children.set(key, []);
      children.get(key).push(item);
    }
    const grow = (parentId, depth) => {
      const nodes = [];
      for (const item of (children.get(parentId) || []).sort(byOrder)) {
        const node = { ...item, depth, children: depth < MAX_DEPTH ? grow(item.id, depth + 1) : [] };
        if (node.type === "submenu" && !node.children.length) {
          onDrop(item, "empty");
          continue;
        }
        nodes.push(node);
      }
      return trimDividers(nodes);
    };
    return grow("", 1);
  }

  function walk(nodes, visit, trail = []) {
    for (const node of nodes) {
      visit(node, trail);
      if (node.children && node.children.length) walk(node.children, visit, [...trail, node]);
    }
  }

  /** The node at `path` with its ancestors, or null. */
  function findByPath(nodes, path) {
    let found = null;
    walk(nodes, (node, trail) => {
      if (!found && node.path === path) found = { node, trail };
    });
    return found;
  }

  FolioNav.tree = { MAX_DEPTH, byOrder, buildTree, walk, findByPath, trimDividers };
})(globalThis);
