/**
 * The demo's only "backend": state seeded from mock data, changed in memory and kept in
 * localStorage. Nothing here is a security control; the role preview only shows what a screen
 * would look like, and a real server must authorize every request itself.
 */
import { buildSeed } from "./data/seed.js";
import { nowIso } from "./utils/format.js";

const STATE_KEY = "folio-platform-admin.state.v1";
const PREFS_KEY = "folio-platform-admin.prefs.v1";
export const CURRENT_ADMIN_ID = "adm_amara";

const readJson = (key) => {
  try {
    return JSON.parse(localStorage.getItem(key));
  } catch {
    return null;
  }
};
const writeJson = (key, value) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
};

const defaultPrefs = () => ({ previewRole: null, slow: false, fail: false, signedIn: true, collapsed: null, closedGroups: [], hiddenColumns: {}, readOnlyNoticeSeen: false });

let state = readJson(STATE_KEY) ?? buildSeed();
const prefs = { ...defaultPrefs(), ...readJson(PREFS_KEY) };
const listeners = new Set();

export const store = {
  get state() {
    return state;
  },
  prefs,

  subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },

  emit() {
    for (const listener of listeners) listener();
  },

  /** Applies a mutation to the state, saves it and re-renders. */
  update(mutate) {
    const result = mutate(state);
    writeJson(STATE_KEY, state);
    this.emit();
    return result;
  },

  setPref(key, value, { silent = false } = {}) {
    prefs[key] = value;
    writeJson(PREFS_KEY, prefs);
    if (!silent) this.emit();
  },

  reset() {
    localStorage.removeItem(STATE_KEY);
    localStorage.removeItem(PREFS_KEY);
    Object.assign(prefs, defaultPrefs());
    state = buildSeed();
    this.emit();
  },

  admin() {
    return state.admins.find((a) => a.id === CURRENT_ADMIN_ID);
  },

  role() {
    const id = prefs.previewRole ?? this.admin().roleId;
    return state.roles.find((r) => r.id === id) ?? state.roles[0];
  },

  can(permission) {
    return !permission || this.role().permissions.includes(permission);
  },

  /** Appends an audit entry. Call inside `update` so it is saved with the change it records. */
  audit(entry) {
    const admin = this.admin();
    const seq = 20001 + state.audit.length;
    state.audit.unshift({
      id: `aud_${seq}`, at: nowIso(), actorId: admin.id, actorName: admin.name, actorType: "admin",
      businessId: null, result: "success", ip: "198.51.100.14",
      requestId: `req_${Math.random().toString(16).slice(2, 14).padEnd(12, "0")}`,
      reason: null, before: null, after: null, metadata: {}, ...entry,
    });
  },
};

/** Ids for records created in the demo. */
export const newId = (prefix) => `${prefix}_${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
