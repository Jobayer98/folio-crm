// Helpers for the expansion mockups (D138). Builds on post-kit; adds named page states and small widgets.
import { ic } from "./kit.mjs";

/**
 * CSS that shows `[data-when="<state>"]` blocks for the current mockup state. The first name is also shown
 * for the default `data` state, so a page opens on its first state.
 */
export const stateCss = (names) => {
  const keys = names.map((n) => n.toLowerCase());
  const rule = (state, k) => `body[data-state="${state}"] [data-when="${k}"]{display:block}body[data-state="${state}"] [data-when-i="${k}"]{display:inline-flex}body[data-state="${state}"] [data-when="${k}"].stack{display:flex}`;
  return `<style>[data-when],[data-when-i]{display:none}${keys.map((k) => rule(k, k)).join("")}${rule("data", keys[0])}</style>`;
};

/** Keeps selects in toolbars and page actions at their natural width. */
export const tbCss = `<style>.toolbar .select,.page-actions .select,.panel-head .select{width:auto;max-width:100%}.page-actions{flex-wrap:wrap}h1 .badge{margin-left:var(--s-2);vertical-align:middle}</style>`;

export const stat = (label, value, foot = "") => `<div class="metric"><span class="metric-label">${label}</span><span class="metric-value tabular">${value}</span>${foot ? `<span class="metric-foot">${foot}</span>` : ""}</div>`;

/** A usage meter: label, used of limit, as a progress bar with text. */
export const meter = (label, used, limit, unit = "") => {
  const pct = Math.round((used / limit) * 100);
  const f = (n) => n.toLocaleString("en-US");
  return `<div class="stack-xs" style="gap:var(--s-1)"><div class="row" style="justify-content:space-between"><span>${label}</span><span class="tabular muted">${f(used)}${unit} of ${f(limit)}${unit}</span></div><div class="progress" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100" aria-label="${label}: ${pct}%"><i style="width:${Math.min(pct, 100)}%${pct >= 90 ? ";background:var(--warning)" : ""}"></i></div></div>`;
};

/** Sample QR-like pattern (decorative; the real code comes from the server). */
export const qr = (seed = 7) => {
  let s = seed, cells = "";
  const n = 25, r = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
  const finder = (x, y) => `<rect x="${x}" y="${y}" width="7" height="7" fill="none" stroke="currentColor" stroke-width="1"/><rect x="${x + 2}" y="${y + 2}" width="3" height="3"/>`;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const inFinder = (x < 8 && y < 8) || (x > n - 9 && y < 8) || (x < 8 && y > n - 9);
    if (!inFinder && r() > 0.52) cells += `<rect x="${x}" y="${y}" width="1" height="1"/>`;
  }
  return `<svg viewBox="-1 -1 ${n + 2} ${n + 2}" width="168" height="168" role="img" aria-label="QR code to scan with your authenticator app" style="color:var(--ink);fill:var(--ink);background:#fff;border:1px solid var(--line);border-radius:var(--r-2);padding:6px">${finder(0.5, 0.5)}${finder(n - 7.5, 0.5)}${finder(0.5, n - 7.5)}${cells}</svg>`;
};

export const sampleNote = (text) => `<p class="muted" style="font-size:var(--text-sm)">${ic("info", "ico-sm")} ${text}</p>`;
