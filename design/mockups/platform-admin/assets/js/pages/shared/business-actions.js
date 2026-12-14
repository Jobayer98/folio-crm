/** Sensitive actions on a business. Business status never changes a subscription or a payment. */
import { multiPick, select, textarea } from "../../components/forms.js";
import { confirmAction, openModal, toast } from "../../components/overlays.js";
import { callout, statusLabel } from "../../components/ui.js";
import { ACCESS_SCOPES } from "../../data/operations.js";
import { business, memberCount, subscriptionOf, workspacesOf } from "../../selectors.js";
import { store } from "../../store.js";
import { nowIso, plural } from "../../utils/format.js";
import { html } from "../../utils/html.js";

export function suspendBusiness(id) {
  const b = business(id);
  const sub = subscriptionOf(id);
  confirmAction({
    title: `Suspend ${b.name}?`,
    description: "Suspension blocks access to the business’s workspaces. It is reversible.",
    danger: true,
    confirmLabel: "Suspend business",
    impact: [
      `${plural(memberCount(id), "member")} lose access to ${plural(workspacesOf(id).length, "workspace")}; signed-in sessions end.`,
      "Automations, reminders and outgoing email pause. Data is kept.",
      `The subscription stays “${statusLabel("subscription", sub.status)}” and keeps billing until you change it separately.`,
    ],
    reason: { options: ["Terms of service violation", "Payment abuse", "Security incident", "Owner request", "Other"], placeholder: "What happened and what would let the business back in" },
    typeToConfirm: b.name,
    onConfirm: ({ reason, note }) => {
      store.update((state) => {
        const record = state.businesses.find((x) => x.id === id);
        record.status = "suspended";
        record.suspension = { at: nowIso(), reason, note, by: store.admin().id };
        store.audit({ action: "business.suspended", resourceType: "business", resourceId: id, businessId: id, reason: `${reason}: ${note}`, before: { status: "active" }, after: { status: "suspended" } });
      });
      toast(`${b.name} suspended`, { detail: "The subscription was not changed." });
    },
  });
}

export function reactivateBusiness(id) {
  const b = business(id);
  confirmAction({
    title: `Reactivate ${b.name}?`,
    confirmLabel: "Reactivate business",
    tone: "warning",
    impact: ["Members can sign in again.", "Paused automations and reminders resume; missed emails are not sent.", "The subscription and unpaid invoices are unchanged."],
    reason: { placeholder: "Why access is being restored" },
    onConfirm: ({ note }) => {
      store.update((state) => {
        const record = state.businesses.find((x) => x.id === id);
        record.status = "active";
        record.suspension = null;
        store.audit({ action: "business.reactivated", resourceType: "business", resourceId: id, businessId: id, reason: note, before: { status: "suspended" }, after: { status: "active" } });
      });
      toast(`${b.name} reactivated`);
    },
  });
}

export function requestSupportAccess(id, { ticketId = "" } = {}) {
  const b = business(id);
  const spaces = workspacesOf(id);
  const tickets = store.state.tickets.filter((t) => t.businessId === id && !["closed", "solved"].includes(t.status));
  openModal({
    title: "Request temporary support access",
    description: `${b.name}’s owner must approve before anything is shared.`,
    size: "lg",
    submitLabel: "Send request",
    pendingLabel: "Sending…",
    body: html`
      ${callout("neutral", "lock", html`<span class="small">Support access never includes leads, deals, contacts, activities or conversations.</span>`)}
      ${multiPick({ name: "scopes", legend: "What you need to see", required: true, options: Object.entries(ACCESS_SCOPES).map(([k, v]) => [k, v.label, v.detail]) })}
      <div class="form-grid">
        ${select({ name: "workspaceId", label: "Workspace", required: true, options: [["all", "All workspaces"], ...spaces.map((w) => [w.id, w.name])], value: spaces.length === 1 ? spaces[0].id : "all" })}
        ${select({ name: "hours", label: "Access lasts", required: true, options: [["1", "1 hour"], ["4", "4 hours"], ["24", "24 hours"]], value: "4" })}
        ${select({ name: "ticketId", label: "Related ticket", className: "full", placeholder: "No ticket", options: tickets.map((t) => [t.id, `${t.id}: ${t.subject}`]), value: ticketId })}
      </div>
      ${textarea({ name: "reason", label: "Reason shown to the owner", required: true, attrs: 'minlength="15" maxlength="400"', hint: "At least 15 characters. The owner reads this before approving." })}`,
    onSubmit: (values) => {
      const requestId = `SA-${215 + store.state.accessRequests.filter((r) => Number(r.id.slice(3)) > 214).length}`;
      store.update((state) => {
        state.accessRequests.unshift({
          id: requestId, businessId: id, ticketId: values.ticketId || null, scopes: values.scopes, durationHours: Number(values.hours), status: "pending_approval",
          workspaceId: values.workspaceId, requestedBy: store.admin().name, requestedAt: nowIso(), reason: values.reason, decidedAt: null, decidedBy: null, expiresAt: null,
          history: [{ at: nowIso(), label: "Access requested", actor: store.admin().name }],
        });
        state.notifications.unshift({ id: `ntf_${requestId}`, at: nowIso(), tone: "info", icon: "key-round", title: "Support access awaiting approval", body: `${requestId} for ${b.name}`, href: `#/support/access/${requestId}`, read: false });
        store.audit({ action: "support_access.requested", resourceType: "support_access", resourceId: requestId, businessId: id, reason: values.reason, after: { status: "pending_approval", scopes: values.scopes, hours: Number(values.hours) } });
      });
      toast("Request sent to the business owner", { detail: `${requestId} is waiting for approval.` });
    },
  });
}
