/** Support tickets and temporary access requests. */
import { select, textarea, validateForm } from "../components/forms.js";
import { confirmAction, perform, toast } from "../components/overlays.js";
import { dataTable } from "../components/table.js";
import { avatar, badge, button, callout, emptyState, identity, kv, linkTabs, metricStrip, notFoundState, pageHeader, panel, statusBadge, statusLabel, statusOptions, timeline, icon } from "../components/ui.js";
import { ACCESS_SCOPES } from "../data/operations.js";
import { admin, business, planLabel, subscriptionOf, user, workspace } from "../selectors.js";
import { store } from "../store.js";
import { dateTime, number, nowIso, relative } from "../utils/format.js";
import { html } from "../utils/html.js";
import { requestSupportAccess } from "./shared/business-actions.js";

const OPEN = ["open", "pending", "on_hold"];
const supportAdmins = () => store.state.admins.filter((a) => a.status === "active" && store.state.roles.find((r) => r.id === a.roleId).permissions.includes("support.manage"));
const assigneeName = (t) => (t.assigneeId ? admin(t.assigneeId).name : "Unassigned");

const tabs = (active) => linkTabs([
  { id: "tickets", label: "Tickets", href: "#/support", count: store.state.tickets.filter((t) => OPEN.includes(t.status)).length },
  { id: "access", label: "Access requests", href: "#/support/access", count: store.state.accessRequests.length },
], active, "Support sections");

const header = () => pageHeader({ title: "Customer Support", description: "Tickets from business members, and the temporary access used to help them." });

export function ticketsPage() {
  const rows = store.state.tickets.map((t) => ({ ...t, business: business(t.businessId), assignee: assigneeName(t) }));
  const table = dataTable({
    id: "tickets",
    label: "Tickets",
    rows,
    defaultSort: { key: "updated", dir: "desc" },
    search: { placeholder: "Search subject, ticket or business", text: (r) => `${r.id} ${r.subject} ${r.business.name}` },
    filters: [
      { key: "status", label: "Status", options: statusOptions("ticket"), value: (r) => r.status },
      { key: "priority", label: "Priority", options: [["urgent", "Urgent"], ["high", "High"], ["normal", "Normal"], ["low", "Low"]], value: (r) => r.priority },
      { key: "assignee", label: "Assignee", options: [["none", "Unassigned"], ...supportAdmins().map((a) => [a.id, a.name])], value: (r) => r.assigneeId ?? "none" },
    ],
    rowHref: (r) => `#/support/${r.id}`,
    rowName: (r) => r.id,
    empty: { icon: "life-buoy", title: "No tickets" },
    columns: [
      { key: "subject", label: "Ticket", hideable: false, className: "max-md", sort: (r) => r.subject, render: (r) => identity(r.subject, `${r.id} · ${r.category}`, { href: `#/support/${r.id}`, noAvatar: true }) },
      { key: "business", label: "Business", className: "max-sm", sort: (r) => r.business.name, render: (r) => html`<span class="truncate">${r.business.name}</span>` },
      { key: "priority", label: "Priority", sort: (r) => ["urgent", "high", "normal", "low"].indexOf(r.priority), render: (r) => statusBadge("priority", r.priority) },
      { key: "status", label: "Status", sort: (r) => r.status, render: (r) => statusBadge("ticket", r.status) },
      { key: "assignee", label: "Assigned to", sort: (r) => r.assignee, render: (r) => (r.assigneeId ? r.assignee : html`<span class="muted">Unassigned</span>`) },
      { key: "updated", label: "Updated", sort: (r) => r.updatedAt, render: (r) => html`<span class="nowrap">${relative(r.updatedAt)}</span>` },
    ],
    rowActions: (r) => [
      { label: "Open ticket", icon: "arrow-right", href: `#/support/${r.id}` },
      !r.assigneeId && { label: "Assign to me", icon: "user-check", permission: "support.manage", onSelect: () => setTicket(r.id, "assigneeId", store.admin().id) },
      { label: "View business", icon: "building-2", href: `#/businesses/${r.businessId}` },
    ],
  });
  return {
    title: "Customer Support",
    crumbs: [["Customer Support"]],
    html: html`${header()}
      ${metricStrip([
        { label: "Open", value: number(rows.filter((r) => r.status === "open").length), hint: "Waiting on us" },
        { label: "Waiting on customer", value: number(rows.filter((r) => r.status === "pending").length) },
        { label: "Unassigned", value: number(rows.filter((r) => !r.assigneeId && OPEN.includes(r.status)).length) },
        { label: "Urgent or high", value: number(rows.filter((r) => ["urgent", "high"].includes(r.priority) && OPEN.includes(r.status)).length) },
      ])}
      ${tabs("tickets")}${table.html}`,
    mount: table.mount,
  };
}

const FIELD_LABELS = { status: "Status", priority: "Priority", assigneeId: "Assignee" };

function setTicket(id, field, value) {
  return perform(() => store.update((state) => {
    const ticket = state.tickets.find((t) => t.id === id);
    const before = ticket[field];
    ticket[field] = value || null;
    ticket.updatedAt = nowIso();
    const shown = field === "assigneeId" ? (value ? admin(value).name : "nobody") : statusLabel(field === "status" ? "ticket" : "priority", value);
    ticket.messages.push({ at: nowIso(), from: "system", authorName: store.admin().name, body: `${FIELD_LABELS[field]} set to ${shown}`, internal: true });
    store.audit({ action: "ticket.updated", resourceType: "ticket", resourceId: id, businessId: ticket.businessId, before: { [field]: before }, after: { [field]: value || null } });
  }), `${FIELD_LABELS[field]} updated`);
}

let composerMode = "reply";

export function ticketDetailPage({ params }) {
  const t = store.state.tickets.find((x) => x.id === params.id);
  if (!t) return { title: "Ticket not found", crumbs: [["Customer Support", "#/support"], ["Not found"]], html: notFoundState("Ticket", "#/support") };
  const b = business(t.businessId);
  const requester = user(t.requesterUserId);
  const sub = subscriptionOf(b.id);
  const requests = store.state.accessRequests.filter((r) => r.businessId === b.id);
  const others = store.state.tickets.filter((x) => x.businessId === b.id && x.id !== t.id);
  const canManage = store.can("support.manage");
  const lock = canManage ? "" : "disabled";

  return {
    title: `${t.id} ${t.subject}`,
    crumbs: [["Customer Support", "#/support"], [t.id]],
    html: html`${pageHeader({ title: t.subject, badges: statusBadge("ticket", t.status), meta: html`<span class="mono">${t.id}</span><a href="#/businesses/${b.id}">${icon("building-2")}${b.name}</a><a href="#/users/${requester.id}">${icon("user")}${requester.name}</a><span>${icon("clock")}Opened ${relative(t.createdAt)}</span>`,
      actions: html`${button({ label: "Request access", icon: "key-round", action: "access", permission: "support.access" })}${t.status === "solved" || t.status === "closed" ? button({ label: "Reopen", icon: "rotate-ccw", action: "reopen", permission: "support.manage" }) : button({ label: "Mark solved", icon: "check", variant: "primary", action: "solve", permission: "support.manage" })}` })}
      <div class="grid cols-side">
        <div class="stack">
          <ol class="thread" aria-label="Conversation">${t.messages.map((m) => (m.from === "system"
            ? html`<li class="thread-system">${icon("info")}<span>${m.body} · ${m.authorName} · ${relative(m.at)}</span></li>`
            : html`<li class="message" data-from="${m.from}" data-internal="${m.internal}">${avatar(m.authorName)}<div class="bubble"><header><strong>${m.authorName}</strong>${m.internal ? badge("Internal note", "warning", "lock") : m.from === "admin" ? badge("Support", "info") : ""}<span class="muted xsmall">${dateTime(m.at)}</span></header><p>${m.body}</p></div></li>`))}</ol>
          ${canManage ? html`<form class="panel composer" data-mode="${composerMode}" novalidate>
            <div class="panel-head"><div class="segmented" role="group" aria-label="Message type"><button type="button" data-mode-button="reply" aria-pressed="${composerMode === "reply"}">Reply to customer</button><button type="button" data-mode-button="note" aria-pressed="${composerMode === "note"}">${icon("lock")}Internal note</button></div></div>
            <div class="panel-body">${textarea({ name: "body", label: composerMode === "reply" ? "Reply" : "Note", required: true, rows: 4, attrs: 'maxlength="2000"', hint: composerMode === "reply" ? `Sent to ${requester.name}.` : "Only platform administrators see this." })}</div>
            <footer class="panel-foot"><button type="submit" class="btn btn-primary">${composerMode === "reply" ? "Send reply" : "Add note"}</button></footer></form>` : callout("neutral", "lock", html`<span class="small">Your role can read tickets but not reply.</span>`)}
        </div>
        <div class="stack">
          ${panel({ title: "Ticket", body: html`<div class="stack">
            ${select({ name: "status", label: "Status", options: statusOptions("ticket"), value: t.status, attrs: `data-field="status" ${lock}` })}
            ${select({ name: "priority", label: "Priority", options: [["low", "Low"], ["normal", "Normal"], ["high", "High"], ["urgent", "Urgent"]], value: t.priority, attrs: `data-field="priority" ${lock}` })}
            ${select({ name: "assigneeId", label: "Assigned to", placeholder: "Unassigned", options: supportAdmins().map((a) => [a.id, a.name]), value: t.assigneeId ?? "", attrs: `data-field="assigneeId" ${lock}` })}</div>` })}
          ${panel({ title: "Business", body: kv([["Name", html`<a href="#/businesses/${b.id}">${b.name}</a>`], ["Status", statusBadge("business", b.status)], ["Plan", planLabel(sub)], ["Subscription", statusBadge("subscription", sub.status)], ["Other tickets", others.length ? html`${others.map((o) => html`<a class="block" href="#/support/${o.id}">${o.id}</a>`)}` : "None"]]) })}
          ${panel({ title: "Support access", flush: true, body: requests.length ? html`<ul class="list">${requests.map((r) => html`<li><a class="row-link" href="#/support/access/${r.id}"><span class="grow"><span class="medium">${r.id}</span><span class="xsmall muted block">${relative(r.requestedAt)}</span></span>${statusBadge("access", r.status)}</a></li>`)}</ul>` : emptyState({ icon: "key-round", title: "No requests" }) })}
        </div>
      </div>`,
    mount: (root) => {
      for (const field of root.querySelectorAll("[data-field]")) {
        field.addEventListener("change", () => {
          const { field: name } = field.dataset;
          if (!setTicket(t.id, name, field.value)) field.value = t[name] ?? "";
        });
      }
      const form = root.querySelector(".composer");
      form?.addEventListener("click", (event) => {
        const mode = event.target.closest("[data-mode-button]")?.dataset.modeButton;
        if (!mode || mode === composerMode) return;
        const draft = form.elements.body.value;
        composerMode = mode;
        store.emit();
        const next = document.querySelector('.composer [name="body"]');
        next.value = draft;
        next.focus();
      });
      form?.addEventListener("submit", (event) => {
        event.preventDefault();
        const values = validateForm(form);
        if (!values) return;
        const note = composerMode === "note";
        perform(() => store.update((state) => {
          const ticket = state.tickets.find((x) => x.id === t.id);
          ticket.messages.push({ at: nowIso(), from: "admin", authorName: store.admin().name, body: values.body, internal: note });
          ticket.updatedAt = nowIso();
          if (!note) {
            if (ticket.status === "open") ticket.status = "pending";
            ticket.assigneeId ??= store.admin().id;
          }
          store.audit({ action: note ? "ticket.note_added" : "ticket.replied", resourceType: "ticket", resourceId: t.id, businessId: b.id });
        }), note ? "Note added" : "Reply sent", note ? null : "Simulated: no email leaves this prototype.");
      });
    },
    actions: {
      access: () => requestSupportAccess(b.id, { ticketId: t.id }),
      solve: () => setTicket(t.id, "status", "solved"),
      reopen: () => setTicket(t.id, "status", "open"),
    },
  };
}

export function accessListPage() {
  const rows = store.state.accessRequests.map((r) => ({ ...r, business: business(r.businessId) }));
  const table = dataTable({
    id: "access",
    label: "Support access requests",
    rows,
    defaultSort: { key: "requested", dir: "desc" },
    search: { placeholder: "Search request, business or person", text: (r) => `${r.id} ${r.business.name} ${r.requestedBy}` },
    filters: [{ key: "status", label: "Status", options: statusOptions("access"), value: (r) => r.status }],
    rowHref: (r) => `#/support/access/${r.id}`,
    rowName: (r) => r.id,
    empty: { icon: "key-round", title: "No access has been requested" },
    columns: [
      { key: "id", label: "Request", hideable: false, sort: (r) => r.id, render: (r) => identity(r.business.name, r.id, { href: `#/support/access/${r.id}`, square: true }) },
      { key: "scopes", label: "Scope", className: "max-md", render: (r) => html`<span class="truncate">${r.scopes.map((s) => ACCESS_SCOPES[s].label).join(", ")}</span>` },
      { key: "by", label: "Requested by", sort: (r) => r.requestedBy, render: (r) => r.requestedBy },
      { key: "status", label: "Approval", sort: (r) => r.status, render: (r) => statusBadge("access", r.status) },
      { key: "expires", label: "Expires", sort: (r) => r.expiresAt ?? "", render: (r) => (r.expiresAt ? html`<span class="nowrap">${relative(r.expiresAt)}</span>` : html`<span class="muted">—</span>`) },
      { key: "requested", label: "Requested", sort: (r) => r.requestedAt, render: (r) => html`<span class="nowrap">${relative(r.requestedAt)}</span>` },
    ],
  });
  return { title: "Access requests", crumbs: [["Customer Support", "#/support"], ["Access requests"]], html: html`${header()}${tabs("access")}${callout("neutral", "lock", html`<span class="small">The business owner approves every request. Access is read only, limited to the named scope, expires by itself and never includes CRM records or conversations.</span>`)}${table.html}`, mount: table.mount };
}

function decide(id, status) {
  const request = store.state.accessRequests.find((r) => r.id === id);
  const b = business(request.businessId);
  const owner = user(b.ownerUserId);
  const labels = { active: "Approved by the business owner", denied: "Denied by the business owner", revoked: "Revoked early" };
  const apply = () => store.update((state) => {
    const record = state.accessRequests.find((r) => r.id === id);
    const before = record.status;
    record.status = status;
    const actor = status === "revoked" ? store.admin().name : owner.name;
    if (status !== "revoked") Object.assign(record, { decidedAt: nowIso(), decidedBy: owner.id });
    if (status === "active") record.expiresAt = new Date(Date.parse(nowIso()) + record.durationHours * 3_600_000).toISOString();
    if (status === "revoked") record.expiresAt = nowIso();
    record.history.unshift({ at: nowIso(), label: before === "pending_approval" && status === "revoked" ? "Request withdrawn" : labels[status], actor });
    store.audit({ action: `support_access.${status === "active" ? "approved" : status}`, resourceType: "support_access", resourceId: id, businessId: b.id, before: { status: before }, after: { status } });
  });
  if (status === "revoked") {
    return confirmAction({
      title: request.status === "active" ? "End this access now?" : "Withdraw this request?",
      confirmLabel: request.status === "active" ? "Revoke access" : "Withdraw request",
      danger: true,
      impact: [request.status === "active" ? "Any open support session closes immediately." : "The owner can no longer approve it."],
      onConfirm: () => {
        apply();
        toast(request.status === "active" ? "Access revoked" : "Request withdrawn");
      },
    });
  }
  return perform(apply, status === "active" ? "Owner approved (simulated)" : "Owner denied (simulated)");
}

export function accessDetailPage({ params }) {
  const r = store.state.accessRequests.find((x) => x.id === params.id);
  if (!r) return { title: "Request not found", crumbs: [["Customer Support", "#/support"], ["Access requests", "#/support/access"], ["Not found"]], html: notFoundState("Access request", "#/support/access") };
  const b = business(r.businessId);
  const live = r.status === "active" || r.status === "pending_approval";
  return {
    title: `${r.id} support access`,
    crumbs: [["Customer Support", "#/support"], ["Access requests", "#/support/access"], [r.id]],
    html: html`${pageHeader({ title: `${r.id}: access to ${b.name}`, badges: statusBadge("access", r.status), description: `Requested by ${r.requestedBy}, ${dateTime(r.requestedAt)}`,
      actions: live ? button({ label: r.status === "active" ? "Revoke access" : "Withdraw request", icon: "ban", variant: "danger-soft", action: "revoke", permission: "support.access" }) : "" })}
      ${r.status === "pending_approval" ? callout("warning", "clock", html`<strong>Waiting for ${user(b.ownerUserId).name}, the business owner.</strong> <span class="secondary">Nothing is shared until they approve.</span>`, html`<span class="xsmall muted">Prototype only:</span>${button({ label: "Simulate approval", size: "sm", action: "approve" })}${button({ label: "Simulate denial", size: "sm", action: "deny" })}`) : ""}
      <div class="grid cols-main align-start">
        <div class="stack">
          ${panel({ title: "Request", body: kv([
            ["Business", html`<a href="#/businesses/${b.id}">${b.name}</a>`], ["Workspace", !r.workspaceId || r.workspaceId === "all" ? "All workspaces" : workspace(r.workspaceId).name], ["Ticket", r.ticketId ? html`<a href="#/support/${r.ticketId}">${r.ticketId}</a>` : "None"],
            ["Reason", r.reason], ["Duration", `${r.durationHours} hour${r.durationHours === 1 ? "" : "s"}`], ["Approval", statusBadge("access", r.status)],
            ["Decided", r.decidedAt ? `${dateTime(r.decidedAt)} by ${user(r.decidedBy).name}` : "Not yet"], [r.status === "active" ? "Expires" : "Ended", r.expiresAt ? html`${dateTime(r.expiresAt)} <span class="muted">${relative(r.expiresAt)}</span>` : "—"],
          ]) })}
          ${panel({ title: "Scope", flush: true, body: html`<ul class="list">${r.scopes.map((s) => html`<li>${icon("eye", "muted")}<span class="grow"><span class="medium">${ACCESS_SCOPES[s].label}</span><span class="xsmall muted block">${ACCESS_SCOPES[s].detail}</span></span></li>`)}<li>${icon("eye-off", "muted")}<span class="grow muted">Leads, deals, contacts, activities and conversations are never included.</span></li></ul>` })}
        </div>
        ${panel({ title: "Audit history", body: timeline(r.history.map((h) => ({ icon: "key-round", tone: /Approved/.test(h.label) ? "success" : /Denied|Revoked/.test(h.label) ? "danger" : "neutral", title: h.label, meta: `${h.actor} · ${dateTime(h.at)}` }))) })}
      </div>`,
    actions: { revoke: () => decide(r.id, "revoked"), approve: () => decide(r.id, "active"), deny: () => decide(r.id, "denied") },
  };
}

