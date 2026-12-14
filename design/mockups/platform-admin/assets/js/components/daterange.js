/** Date range picker: presets plus a custom from/to. The choice is remembered per page id. */
import { store } from "../store.js";
import { addDays, date, now } from "../utils/format.js";
import { html, raw } from "../utils/html.js";
import { icon } from "./ui.js";

const PRESETS = [["7", "7 days"], ["30", "30 days"], ["90", "90 days"], ["365", "12 months"], ["custom", "Custom"]];
const ranges = new Map();

const stateFor = (id, fallback) => {
  if (!ranges.has(id)) ranges.set(id, { preset: fallback, from: addDays(now().toISOString(), -30).slice(0, 10), to: now().toISOString().slice(0, 10) });
  return ranges.get(id);
};

/** The selected window and the equally long window before it, for comparisons. */
export function rangeBounds(id, fallback = "30") {
  const state = stateFor(id, fallback);
  const to = state.preset === "custom" ? new Date(`${state.to}T23:59:59Z`) : now();
  const from = state.preset === "custom" ? new Date(`${state.from}T00:00:00Z`) : new Date(to - Number(state.preset) * 86_400_000);
  const length = to - from;
  const label = state.preset === "custom" ? `${date(from)} to ${date(to)}` : `last ${PRESETS.find((p) => p[0] === state.preset)[1]}`;
  return {
    from, to, label,
    contains: (iso) => Boolean(iso) && new Date(iso) >= from && new Date(iso) <= to,
    before: (iso) => Boolean(iso) && new Date(iso) >= new Date(from - length) && new Date(iso) < from,
  };
}

export function rangeControl(id, fallback = "30") {
  const state = stateFor(id, fallback);
  return html`<div class="daterange" data-range="${id}" role="group" aria-label="Date range">
    <div class="segmented">${PRESETS.map(([v, l]) => html`<button type="button" data-preset="${v}" aria-pressed="${state.preset === v}">${v === "custom" ? icon("calendar") : ""}${l}</button>`)}</div>
    ${state.preset === "custom" ? html`<label><span class="sr-only">From date</span><input class="input" type="date" data-bound="from" value="${state.from}" max="${state.to}" ${raw('style="width:auto"')}></label><span class="muted small">to</span><label><span class="sr-only">To date</span><input class="input" type="date" data-bound="to" value="${state.to}" min="${state.from}" ${raw('style="width:auto"')}></label>` : ""}
  </div>`;
}

/** Wires every range control under `root`; `onChange` should re-render the page. */
export function mountRanges(root, onChange) {
  for (const node of root.querySelectorAll("[data-range]")) {
    const state = ranges.get(node.dataset.range);
    node.addEventListener("click", (event) => {
      const preset = event.target.closest("[data-preset]")?.dataset.preset;
      if (!preset) return;
      state.preset = preset;
      onChange(`[data-range="${node.dataset.range}"] [data-preset="${preset}"]`);
    });
    node.addEventListener("change", (event) => {
      const bound = event.target.dataset.bound;
      if (!bound || !event.target.value) return;
      state[bound] = event.target.value;
      if (state.from > state.to) state[bound === "from" ? "to" : "from"] = state[bound];
      onChange(`[data-range="${node.dataset.range}"] [data-bound="${bound}"]`);
    });
  }
  return store;
}
