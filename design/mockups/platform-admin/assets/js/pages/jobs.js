/** Background jobs: what is queued, what failed, and safe ways to retry or cancel. */
import { confirmAction, toast } from "../components/overlays.js";
import { dataTable, presetFilters } from "../components/table.js";
import { button, callout, kv, metricStrip, notFoundState, pageHeader, panel, statusBadge, statusOptions, timeline } from "../components/ui.js";
import { business } from "../selectors.js";
import { store } from "../store.js";
import { dateTime, number, nowIso, relative } from "../utils/format.js";
import { html } from "../utils/html.js";

const RETRYABLE = ["failed", "dead", "delayed"];
const CANCELLABLE = ["pending", "delayed"];
const find = (id) => store.state.jobs.find((j) => j.id === id);

function act(id, kind) {
  const job = find(id);
  const retry = kind === "retry";
  confirmAction({
    title: retry ? "Retry this job?" : "Cancel this job?",
    description: `${job.type} · ${job.id}`,
    confirmLabel: retry ? "Retry now" : "Cancel job",
    danger: !retry,
    tone: retry ? "warning" : "danger",
    impact: retry
      ? ["The job runs again with the same payload.", "Handlers skip work they have already done, but a sent email cannot be taken back.", job.error ? "If the cause is not fixed it will fail again." : "It skips the wait it was scheduled for."]
      : ["The job is removed from the queue and will not run.", "This cannot be undone; the work must be triggered again."],
    reason: retry ? null : { placeholder: "Why this work should not run" },
    onConfirm: ({ note }) => {
      store.update((state) => {
        const record = state.jobs.find((j) => j.id === id);
        const before = record.status;
        Object.assign(record, retry ? { status: "pending", scheduledFor: null, finishedAt: null, retriedAt: nowIso() } : { status: "cancelled", scheduledFor: null, finishedAt: nowIso(), cancelledAt: nowIso() });
        store.audit({ action: retry ? "job.retried" : "job.cancelled", resourceType: "job", resourceId: id, businessId: record.businessId, reason: note ?? null, before: { status: before }, after: { status: record.status } });
      });
      toast(retry ? "Job queued again" : "Job canceled", { detail: job.id });
    },
  });
}

const actionsFor = (j) => [
  { label: "View job", icon: "arrow-right", href: `#/jobs/${j.id}` },
  RETRYABLE.includes(j.status) && { label: "Retry", icon: "rotate-cw", permission: "operations.manage", onSelect: () => act(j.id, "retry") },
  CANCELLABLE.includes(j.status) && { label: "Cancel", icon: "circle-x", danger: true, permission: "operations.manage", onSelect: () => act(j.id, "cancel") },
].filter(Boolean);

export function jobsPage({ query }) {
  const jobs = store.state.jobs;
  const count = (status, queue) => jobs.filter((j) => j.status === status && (!queue || j.queue === queue)).length;
  const queues = [...new Set(jobs.map((j) => j.queue))].sort();
  const STATES = [["pending", "Pending"], ["running", "Running"], ["delayed", "Delayed"], ["failed", "Failed"], ["dead", "Dead letter"], ["completed", "Completed"]];

  const config = {
    id: "jobs",
    label: "Jobs",
    rows: jobs.map((j) => ({ ...j, businessName: j.businessId ? business(j.businessId).name : "Platform" })),
    defaultSort: { key: "created", dir: "desc" },
    search: { placeholder: "Search job ID, type or business", text: (r) => `${r.id} ${r.type} ${r.businessName}` },
    filters: [
      { key: "status", label: "Status", options: statusOptions("job"), value: (r) => r.status },
      { key: "queue", label: "Queue", options: queues.map((q) => [q, q]), value: (r) => r.queue },
    ],
    rowHref: (r) => `#/jobs/${r.id}`,
    rowName: (r) => r.id,
    empty: { icon: "cpu", title: "No jobs" },
    columns: [
      { key: "id", label: "Job", hideable: false, sort: (r) => r.id, render: (r) => html`<span class="cell-main"><span class="t"><a class="title mono" href="#/jobs/${r.id}">${r.id}</a><span>${r.type}</span></span></span>` },
      { key: "queue", label: "Queue", sort: (r) => r.queue, render: (r) => r.queue },
      { key: "business", label: "Business", className: "max-sm", sort: (r) => r.businessName, render: (r) => html`<span class="truncate">${r.businessName}</span>` },
      { key: "status", label: "Status", sort: (r) => r.status, render: (r) => statusBadge("job", r.status) },
      { key: "attempts", label: "Attempts", num: true, sort: (r) => r.attempts, render: (r) => `${r.attempts} / ${r.maxAttempts}` },
      { key: "error", label: "Error", className: "max-md", render: (r) => (r.error ? html`<span class="truncate mono" title="${r.error}">${r.error}</span>` : html`<span class="muted">—</span>`) },
      { key: "created", label: "Created", sort: (r) => r.createdAt, render: (r) => html`<span class="nowrap">${relative(r.createdAt)}</span>` },
    ],
    rowActions: actionsFor,
  };
  presetFilters(config.id, config, query);
  const table = dataTable(config);

  return {
    title: "Background Jobs",
    crumbs: [["Background Jobs"]],
    html: html`${pageHeader({ title: "Background Jobs", description: "Work the platform does outside a request: email, webhooks, reminders, billing and maintenance." })}
      ${metricStrip(STATES.map(([key, label]) => ({ label, value: number(count(key)), href: `#/jobs?status=${key}`, hint: key === "dead" ? "Needs a person" : key === "completed" ? "Last 24 hours" : "Now" })), "Jobs by status")}
      ${panel({ title: "Queues", flush: true, body: html`<div class="table-wrap" tabindex="0" role="region" aria-label="Queue overview"><table class="table"><thead><tr><th scope="col">Queue</th>${STATES.map(([, label]) => html`<th scope="col" class="col-num">${label}</th>`)}</tr></thead><tbody>${queues.map((q) => html`<tr><td><a class="medium" href="#/jobs?queue=${q}">${q}</a></td>${STATES.map(([key]) => {
        const n = count(key, q);
        return html`<td class="col-num ${n === 0 ? "muted" : key === "dead" || key === "failed" ? "text-danger strong" : ""}">${n}</td>`;
      })}</tr>`)}</tbody></table></div>` })}
      ${table.html}`,
    mount: table.mount,
  };
}

function history(job) {
  const events = [{ icon: "plus", title: "Queued", meta: dateTime(job.createdAt) }];
  if (job.startedAt) events.push({ icon: "play", tone: "info", title: job.attempts > 1 ? `Attempt ${job.attempts} started` : "Started", meta: dateTime(job.startedAt) });
  if (job.status === "completed") events.push({ icon: "check", tone: "success", title: "Completed", meta: `${dateTime(job.finishedAt)} · ${job.durationMs} ms` });
  if (job.status === "failed") events.push({ icon: "x", tone: "danger", title: "Attempt failed", meta: `${dateTime(job.finishedAt)} · will not retry by itself` });
  if (job.status === "dead") events.push({ icon: "octagon-x", tone: "danger", title: "Moved to dead letter", meta: `${dateTime(job.finishedAt)} · all ${job.maxAttempts} attempts used` });
  if (job.status === "delayed") events.push({ icon: "hourglass", tone: "warning", title: "Waiting to run", meta: dateTime(job.scheduledFor) });
  if (job.retriedAt) events.push({ icon: "rotate-cw", tone: "info", title: "Retried by an administrator", meta: dateTime(job.retriedAt) });
  if (job.cancelledAt) events.push({ icon: "circle-x", title: "Canceled by an administrator", meta: dateTime(job.cancelledAt) });
  return events.reverse();
}

export function jobDetailPage({ params }) {
  const job = find(params.id);
  if (!job) return { title: "Job not found", crumbs: [["Background Jobs", "#/jobs"], ["Not found"]], html: notFoundState("Job", "#/jobs") };
  const b = job.businessId ? business(job.businessId) : null;
  return {
    title: job.id,
    crumbs: [["Background Jobs", "#/jobs"], [job.id]],
    html: html`${pageHeader({ title: job.id, badges: statusBadge("job", job.status), description: `${job.type} on the ${job.queue} queue`, actions: html`
        ${RETRYABLE.includes(job.status) ? button({ label: "Retry", icon: "rotate-cw", variant: "primary", action: "retry", permission: "operations.manage" }) : ""}
        ${CANCELLABLE.includes(job.status) ? button({ label: "Cancel job", icon: "circle-x", variant: "danger-soft", action: "cancel", permission: "operations.manage" }) : ""}` })}
      ${job.error ? callout(job.status === "dead" ? "danger" : "warning", "triangle-alert", html`<strong>Last error</strong><div class="mono mt-1">${job.error}</div>`) : ""}
      <div class="grid cols-main align-start">
        <div class="stack">
          ${panel({ title: "Details", body: kv([
            ["Job ID", html`<span class="mono">${job.id}</span>`], ["Type", html`<span class="mono">${job.type}</span>`], ["Queue", html`<a href="#/jobs?queue=${job.queue}">${job.queue}</a>`],
            ["Business", b ? html`<a href="#/businesses/${b.id}">${b.name}</a>` : "Platform-wide"], ["Status", statusBadge("job", job.status)], ["Attempts", `${job.attempts} of ${job.maxAttempts}`], ["Created", dateTime(job.createdAt)],
          ]) })}
          ${panel({ title: "Payload", description: "Sanitized: addresses, content and credentials are removed", body: html`<pre class="code" tabindex="0">${JSON.stringify(job.payload, null, 2)}</pre>` })}
        </div>
        ${panel({ title: "Timeline", body: timeline(history(job)) })}
      </div>`,
    actions: { retry: () => act(job.id, "retry"), cancel: () => act(job.id, "cancel") },
  };
}
