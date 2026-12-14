// Command palette matching over what the resolver already allowed, so search can never show more than the sidebar.
(function (root) {
  "use strict";
  const FolioNav = (root.FolioNav = root.FolioNav || {});

  /** Flattens a resolved model into searchable destinations: links only, each with its group and ancestors. */
  function searchEntries(model) {
    const entries = [];
    const add = (nodes, groupLabel) =>
      FolioNav.tree.walk(nodes, (node, trail) => {
        if (node.type !== "link" || node.disabled || !node.path) return;
        entries.push({
          id: node.id, label: node.label, path: node.path, icon: node.icon || trail[0]?.icon,
          group: groupLabel, trail: trail.map((t) => t.label),
          // A renamed item still answers to its system name.
          keywords: [...(node.keywords || []), ...(node.systemLabel !== node.label ? [node.systemLabel] : [])],
        });
      });
    for (const group of model.groups) add(group.items, group.label);
    add(model.footer, "System");
    return entries;
  }

  function search(entries, query) {
    const q = query.trim().toLocaleLowerCase();
    if (!q) return entries.map((entry) => ({ entry, score: 0 }));
    const score = (entry) => {
      const label = entry.label.toLocaleLowerCase();
      if (label.startsWith(q)) return 5;
      if (label.split(/\s+/).some((w) => w.startsWith(q))) return 4;
      if (label.includes(q)) return 3;
      if (entry.keywords.some((k) => k.toLocaleLowerCase().includes(q))) return 2;
      if ([entry.group, ...entry.trail].some((t) => t.toLocaleLowerCase().includes(q))) return 1;
      return 0;
    };
    return entries.map((entry) => ({ entry, score: score(entry) })).filter((r) => r.score).sort((a, b) => b.score - a.score);
  }

  /** Splits text into [chunk, matched] pairs; the caller escapes each chunk. */
  function highlight(text, query) {
    const q = query.trim().toLocaleLowerCase();
    const at = q ? text.toLocaleLowerCase().indexOf(q) : -1;
    if (at < 0) return [[text, false]];
    return [[text.slice(0, at), false], [text.slice(at, at + q.length), true], [text.slice(at + q.length), false]].filter(([t]) => t);
  }

  FolioNav.search = { searchEntries, search, highlight };
})(globalThis);
