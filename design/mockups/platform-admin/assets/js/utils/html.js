/**
 * Tiny templating helpers. Every interpolated value is HTML-escaped unless it is already
 * a SafeHtml produced by `html` or `raw`, so mock data and typed input can never become markup.
 * Booleans render as "true" or "false" so they work in ARIA and data attributes; use a ternary
 * for optional markup.
 */
class SafeHtml {
  constructor(value) {
    this.value = value;
  }
  toString() {
    return this.value;
  }
}

const ENTITIES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

export const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ENTITIES[c]);

function toHtml(value) {
  if (value instanceof SafeHtml) return value.value;
  if (Array.isArray(value)) return value.map(toHtml).join("");
  if (value === null || value === undefined) return "";
  return escapeHtml(value);
}

export function html(strings, ...values) {
  let out = strings[0];
  for (let i = 0; i < values.length; i += 1) out += toHtml(values[i]) + strings[i + 1];
  return new SafeHtml(out);
}

/** Marks a string as trusted markup. Only for markup built by this code base, never for data. */
export const raw = (value) => new SafeHtml(String(value));

/** Renders a SafeHtml (or list of them) into an element. */
export function setHtml(element, content) {
  element.innerHTML = toHtml(content);
}
