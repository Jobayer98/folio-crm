// Everything that survives a refresh, in three separately keyed layers:
//   simulation          the prototype controls (stands in for the server's session and workspace data)
//   workspace overrides shared by everyone in a workspace
//   preferences         one person in one workspace
(function (root) {
  "use strict";
  const FolioNav = (root.FolioNav = root.FolioNav || {});
  const PREFIX = "folio.nav.v1.";

  const memory = new Map();
  const read = (key) => {
    try {
      const raw = root.localStorage.getItem(PREFIX + key);
      return raw === null ? (memory.get(key) ?? null) : JSON.parse(raw);
    } catch { return memory.get(key) ?? null; }
  };
  const write = (key, value) => {
    memory.set(key, value);
    try { root.localStorage.setItem(PREFIX + key, JSON.stringify(value)); } catch { /* private mode or full: keep in memory */ }
  };
  const remove = (key) => {
    memory.delete(key);
    try { root.localStorage.removeItem(PREFIX + key); } catch { /* storage unavailable */ }
  };

  function defaultSim() {
    const { WORKSPACES, ROLES } = FolioNav.mocks;
    return {
      workspace: "folio",
      theme: null,
      sidebarState: "ready",
      slow: false,
      stress: false,
      workspaces: Object.fromEntries(Object.entries(WORKSPACES).map(([id, w]) => [id, { role: w.role, plan: w.plan, flags: { ...w.flags }, customPermissions: [...ROLES.custom.permissions] }])),
    };
  }

  /** Stored simulation state, with anything unrecognised replaced by its default. */
  function loadSim() {
    const { WORKSPACES, ROLES, PLANS, FLAGS } = FolioNav.mocks;
    const base = defaultSim();
    const raw = read("sim");
    if (!raw || typeof raw !== "object") return base;
    if (Object.hasOwn(WORKSPACES, raw.workspace)) base.workspace = raw.workspace;
    if (raw.theme === "light" || raw.theme === "dark") base.theme = raw.theme;
    base.slow = raw.slow === true;
    base.stress = raw.stress === true;
    for (const [id, saved] of Object.entries(base.workspaces)) {
      const from = raw.workspaces?.[id];
      if (!from) continue;
      if (Object.hasOwn(ROLES, from.role)) saved.role = from.role;
      if (Object.hasOwn(PLANS, from.plan)) saved.plan = from.plan;
      for (const flag of Object.keys(FLAGS)) if (typeof from.flags?.[flag] === "boolean") saved.flags[flag] = from.flags[flag];
      if (Array.isArray(from.customPermissions)) saved.customPermissions = from.customPermissions.filter((p) => typeof p === "string");
    }
    return base;
  }

  FolioNav.store = {
    defaultSim,
    loadSim,
    saveSim: (sim) => write("sim", sim),
    // No stored override means the workspace's seeded customization; a stored empty one means system defaults.
    loadOverrides: (ws) => read(`workspace.${ws}`) ?? structuredClone(FolioNav.mocks.WORKSPACES[ws].overrides),
    saveOverrides: (ws, overrides) => write(`workspace.${ws}`, overrides),
    loadPrefs: (ws, userId) => FolioNav.validator.sanitizePrefs(read(`user.${ws}.${userId}`)),
    savePrefs: (ws, userId, prefs) => write(`user.${ws}.${userId}`, prefs),
    resetPrefs: (ws, userId) => remove(`user.${ws}.${userId}`),
    resetAll() {
      memory.clear();
      try {
        Object.keys(root.localStorage).filter((k) => k.startsWith(PREFIX)).forEach((k) => root.localStorage.removeItem(k));
      } catch { /* storage unavailable */ }
    },
  };
})(globalThis);
