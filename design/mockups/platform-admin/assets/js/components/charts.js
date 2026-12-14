/**
 * Chart.js wrapper. Each chart has one axis, takes its colours from the tokens, shows a legend
 * when there is more than one series, and offers the same numbers as a table. If the library
 * cannot load (offline), the table is shown instead of the drawing.
 */
import { $$ } from "../utils/dom.js";
import { html, setHtml } from "../utils/html.js";

const pending = new Map();
let live = [];
let sequence = 0;

const token = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

const dataTableOf = (labels, series, format) => html`<div class="table-wrap"><table class="table"><thead><tr><th scope="col">Period</th>${series.map((s) => html`<th scope="col" class="col-num">${s.label}</th>`)}</tr></thead><tbody>${labels.map((l, i) => html`<tr><td>${l}</td>${series.map((s) => html`<td class="col-num">${format(s.data[i])}</td>`)}</tr>`)}</tbody></table></div>`;

/**
 * @param {{type:"line"|"bar", labels:string[], series:{label:string,data:number[]}[], format?:(n:number)=>string, summary:string, size?:string, area?:boolean, stacked?:boolean}} config
 */
export function chart(config) {
  const id = `chart-${(sequence += 1)}`;
  const format = config.format ?? ((n) => new Intl.NumberFormat("en-US").format(n));
  pending.set(id, { ...config, format });
  const legend = config.series.length > 1 ? html`<div class="legend" aria-hidden="true">${config.series.map((s, i) => html`<span><i data-c="${i + 1}" ${config.type === "line" ? "data-line" : ""}></i>${s.label}</span>`)}</div>` : "";
  return html`<figure class="stack-sm">${legend}<div class="chart" data-chart="${id}" data-size="${config.size ?? ""}"><canvas role="img" aria-label="${config.summary}"></canvas></div>
    <details class="small"><summary class="muted">View as table</summary>${dataTableOf(config.labels, config.series, format)}</details></figure>`;
}

export function destroyCharts() {
  for (const instance of live) instance.destroy();
  live = [];
}

export function mountCharts(root) {
  for (const node of $$("[data-chart]", root)) {
    const config = pending.get(node.dataset.chart);
    if (!config) continue;
    pending.delete(node.dataset.chart);
    const { Chart } = window;
    if (!Chart) {
      node.classList.add("chart-fallback");
      setHtml(node, html`<p class="small muted">The chart library did not load, so the figures are shown as a table.</p>${dataTableOf(config.labels, config.series, config.format)}`);
      continue;
    }
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const line = config.type === "line";
    live.push(new Chart(node.querySelector("canvas"), {
      type: config.type,
      data: {
        labels: config.labels,
        datasets: config.series.map((s, i) => {
          const color = token(`--chart-${i + 1}`);
          return line
            ? { label: s.label, data: s.data, borderColor: color, borderWidth: 2, pointRadius: 0, pointHoverRadius: 4, pointHoverBackgroundColor: color, pointHoverBorderColor: "#fff", pointHoverBorderWidth: 2, tension: 0.25, fill: config.area && i === 0 ? "origin" : false, backgroundColor: `${color}14` }
            : { label: s.label, data: s.data, backgroundColor: color, borderRadius: config.stacked ? 0 : { topLeft: 4, topRight: 4 }, borderSkipped: "bottom", maxBarThickness: 18, categoryPercentage: 0.7, barPercentage: 0.85, borderColor: "#fff", borderWidth: config.stacked ? { top: 2 } : 0 };
        }),
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: reduced ? false : { duration: 200 },
        interaction: { mode: "index", intersect: false },
        plugins: {
          legend: { display: false },
          tooltip: { backgroundColor: "#0f172a", padding: 10, cornerRadius: 6, titleFont: { family: "Inter", weight: "500" }, bodyFont: { family: "Inter" }, boxPadding: 4, usePointStyle: true, callbacks: { label: (ctx) => ` ${ctx.dataset.label}: ${config.format(ctx.parsed.y)}` } },
        },
        scales: {
          x: { stacked: config.stacked, grid: { display: false }, border: { color: token("--border-strong") }, ticks: { color: token("--text-3"), font: { family: "Inter", size: 11 }, maxRotation: 0, autoSkip: true, autoSkipPadding: 16 } },
          y: { stacked: config.stacked, beginAtZero: true, grid: { color: token("--chart-grid") }, border: { display: false }, ticks: { color: token("--text-3"), font: { family: "Inter", size: 11 }, maxTicksLimit: 5, callback: (v) => config.axis?.(v) ?? config.format(v) } },
        },
      },
    }));
  }
}
