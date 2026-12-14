/** Subscription changes. None of them changes the business status. */
import { radioCards, select } from "../../components/forms.js";
import { confirmAction, openModal, perform, toast } from "../../components/overlays.js";
import { badge, callout } from "../../components/ui.js";
import { periodPrice } from "../../data/billing.js";
import { ENTITLEMENTS } from "../../data/catalog.js";
import { business, currentVersion, entitlementsFor, moduleByKey, plan, planLabel, subscription, usageOf, versionOf } from "../../selectors.js";
import { store } from "../../store.js";
import { addDays, date, daysBetween, limitText, money, now, nowIso } from "../../utils/format.js";
import { html, setHtml } from "../../utils/html.js";

const change = (id, mutate, audit) =>
  store.update((state) => {
    const sub = state.subscriptions.find((s) => s.id === id);
    const before = { plan: planLabel(sub), interval: sub.interval, status: sub.status };
    const event = mutate(sub);
    sub.events.push({ at: nowIso(), actor: store.admin().name, ...event });
    store.audit({ resourceType: "subscription", resourceId: id, businessId: sub.businessId, before, after: { plan: planLabel(sub), interval: sub.interval, status: sub.status }, ...audit });
  });

/** What changes if `sub` moves to another plan: price, timing, lost modules and exceeded limits. */
function preview(sub, planId, interval) {
  const target = currentVersion(plan(planId));
  const next = { ...sub, planId, planVersion: target.version, interval };
  const nowMonthly = periodPrice(store.state.plans, sub) / (sub.interval === "annual" ? 12 : 1);
  const nextPrice = periodPrice(store.state.plans, next);
  const nextMonthly = nextPrice / (interval === "annual" ? 12 : 1);
  const usage = usageOf(sub.businessId);
  const limits = entitlementsFor(next);
  const over = ENTITLEMENTS.filter((e) => e.group === "limits" && limits[e.key] !== "unlimited" && usage[e.key] > limits[e.key]);
  const lost = versionOf(sub.planId, sub.planVersion).modules.filter((m) => !target.modules.includes(m));
  const upgrade = nextMonthly >= nowMonthly;
  const total = Math.max(1, daysBetween(sub.currentPeriodStart, sub.currentPeriodEnd));
  const left = Math.max(0, daysBetween(now(), sub.currentPeriodEnd));
  const proration = sub.status === "trialing" ? 0 : Math.max(0, Math.round((nextMonthly - nowMonthly) * (left / 30) * 100) / 100);
  return { target, nextPrice, upgrade, over, lost, proration, left, total, limits, usage };
}

export function changePlan(subId) {
  const sub = subscription(subId);
  const b = business(sub.businessId);
  const options = store.state.plans.filter((p) => p.status === "active").map((p) => [p.id, `${p.name} (v${currentVersion(p).version}) · ${money(currentVersion(p).pricing.monthly)}/mo`]);
  const ended = ["canceled", "expired"].includes(sub.status);

  const summary = (planId, interval) => {
    if (planId === sub.planId && interval === sub.interval && currentVersion(plan(planId)).version === sub.planVersion) return callout("neutral", "info", html`<span class="small">This is the current plan. Choose another plan or billing interval.</span>`);
    const p = preview(sub, planId, interval);
    return html`<div class="stack-sm">
      <div class="row-wrap">${badge(ended ? "Restart" : p.upgrade ? "Upgrade" : "Downgrade", p.upgrade ? "info" : "warning", p.upgrade ? "arrow-up" : "arrow-down")}<span class="small"><strong>${money(p.nextPrice)}</strong> per ${interval === "annual" ? "year" : "month"} from the ${ended || p.upgrade ? "moment you confirm" : `next renewal, ${date(sub.currentPeriodEnd)}`}</span></div>
      <p class="small secondary">${ended ? "A new billing period starts today." : p.upgrade ? `About ${money(p.proration, { cents: true })} is added to the next invoice for the ${p.left} days left in this period.` : "Nothing is charged or refunded today."}</p>
      ${p.over.length ? callout("warning", "triangle-alert", html`<span class="small"><strong>Current use is above the new limits</strong></span><ul class="small">${p.over.map((e) => html`<li>${e.label}: ${limitText(p.usage[e.key])} used, ${limitText(p.limits[e.key])} allowed</li>`)}</ul><span class="small">Existing data stays; adding more is blocked until usage is under the limit.</span>`) : ""}
      ${p.lost.length ? callout("warning", "blocks", html`<span class="small">Modules that will switch off: <strong>${p.lost.map((m) => moduleByKey(m).name).join(", ")}</strong></span>`) : ""}
    </div>`;
  };

  openModal({
    title: ended ? "Start a new subscription" : "Change plan",
    description: `${b.name} is on ${planLabel(sub)}, billed ${sub.interval === "annual" ? "annually" : "monthly"}.`,
    size: "lg",
    submitLabel: "Confirm change",
    body: html`${select({ name: "planId", label: "Plan", required: true, options, value: sub.planId === "plan_early" ? "plan_starter" : sub.planId })}
      ${radioCards({ name: "interval", legend: "Billing interval", required: true, value: sub.interval, options: [["monthly", "Monthly"], ["annual", "Annual", "Two months free"]] })}
      <div data-preview></div>`,
    rules: (v) => (!ended && v.planId === sub.planId && v.interval === sub.interval && currentVersion(plan(v.planId)).version === sub.planVersion ? { planId: "Choose a different plan or interval." } : {}),
    onMount: (_overlay, form) => {
      const update = () => setHtml(form.querySelector("[data-preview]"), summary(form.elements.planId.value, form.elements.interval.value));
      form.addEventListener("change", update);
      update();
    },
    onSubmit: ({ planId, interval }) => {
      const p = preview(sub, planId, interval);
      const name = `${plan(planId).name} v${p.target.version}`;
      const apply = (s) => Object.assign(s, { planId, planVersion: p.target.version, interval, pendingChange: null });
      if (ended) {
        change(subId, (s) => {
          apply(s);
          Object.assign(s, { status: "active", endedAt: null, paidStartAt: nowIso(), currentPeriodStart: nowIso(), currentPeriodEnd: addDays(nowIso(), interval === "annual" ? 365 : 30), cancelAtPeriodEnd: false, couponCode: null });
          return { type: "Restarted", detail: name };
        }, { action: "subscription.restarted" });
        toast("Subscription restarted", { detail: `${b.name} is on ${name}.` });
      } else if (p.upgrade) {
        change(subId, (s) => {
          apply(s);
          return { type: "Upgraded", detail: `${name}, effective immediately` };
        }, { action: "subscription.upgraded", metadata: { proration: p.proration } });
        toast("Upgrade applied", { detail: `${b.name} is on ${name}.` });
      } else {
        change(subId, (s) => {
          s.pendingChange = { planId, planVersion: p.target.version, interval, effectiveAt: s.currentPeriodEnd };
          return { type: "Downgrade scheduled", detail: `${name} from ${date(s.currentPeriodEnd)}` };
        }, { action: "subscription.downgrade_scheduled" });
        toast("Downgrade scheduled", { detail: `Takes effect on ${date(subscription(subId).currentPeriodEnd)}.` });
      }
    },
  });
}

export function cancelScheduledChange(subId) {
  perform(() => change(subId, (s) => {
    s.pendingChange = null;
    return { type: "Scheduled change removed", detail: "Stays on the current plan" };
  }, { action: "subscription.change_cancelled" }), "Scheduled change removed");
}

export function extendTrial(subId) {
  const sub = subscription(subId);
  const expired = sub.status === "expired";
  const base = expired ? nowIso() : sub.trialEndsAt;
  confirmAction({
    title: expired ? "Reopen the trial" : "Extend the trial",
    description: expired ? "The trial ended without a payment method." : `The trial ends on ${date(sub.trialEndsAt)}.`,
    confirmLabel: "Extend trial",
    tone: "warning",
    extra: select({ name: "days", label: "Extra time", required: true, options: [["3", "3 days"], ["7", "7 days"], ["14", "14 days"]], value: "7" }),
    reason: { placeholder: "Why this trial is being extended" },
    onConfirm: ({ days, note }) => {
      const endsAt = addDays(base, Number(days));
      change(subId, (s) => {
        Object.assign(s, { status: "trialing", trialEndsAt: endsAt, currentPeriodEnd: endsAt, endedAt: null });
        return { type: "Trial extended", detail: `${days} more days, until ${date(endsAt)}` };
      }, { action: "subscription.trial_extended", reason: note });
      toast("Trial extended", { detail: `Now ends on ${date(endsAt)}.` });
    },
  });
}

export function cancelSubscription(subId) {
  const sub = subscription(subId);
  const b = business(sub.businessId);
  confirmAction({
    title: `Cancel ${b.name}’s subscription?`,
    danger: true,
    confirmLabel: "Cancel subscription",
    impact: [
      `At period end: access to paid features lasts until ${date(sub.currentPeriodEnd)}.`,
      "Immediately: paid features stop now. No refund is issued automatically.",
      "The business account stays open and its data is kept.",
    ],
    extra: radioCards({ name: "when", legend: "When", required: true, value: "period_end", options: [["period_end", "At period end", date(sub.currentPeriodEnd)], ["now", "Immediately", "Cannot be undone"]] }),
    reason: { options: ["Customer request", "Non-payment", "Moving to another product", "Other"] },
    onConfirm: ({ when, reason, note }) => {
      change(subId, (s) => {
        if (when === "now") {
          Object.assign(s, { status: "canceled", endedAt: nowIso(), cancelAtPeriodEnd: false, pendingChange: null });
          return { type: "Canceled", detail: reason };
        }
        s.cancelAtPeriodEnd = true;
        return { type: "Cancellation scheduled", detail: `Cancel at period end: ${reason}` };
      }, { action: when === "now" ? "subscription.canceled" : "subscription.cancel_scheduled", reason: `${reason}: ${note}` });
      toast(when === "now" ? "Subscription canceled" : "Cancellation scheduled");
    },
  });
}

export function keepSubscription(subId) {
  perform(() => change(subId, (s) => {
    s.cancelAtPeriodEnd = false;
    return { type: "Cancellation removed", detail: "The subscription renews as before" };
  }, { action: "subscription.cancel_removed" }), "Subscription will renew");
}

export function togglePause(subId) {
  const sub = subscription(subId);
  const paused = sub.status === "paused";
  confirmAction({
    title: paused ? "Resume the subscription?" : "Pause the subscription?",
    confirmLabel: paused ? "Resume" : "Pause",
    tone: "warning",
    impact: paused ? ["Billing restarts today with a new period.", "Paid features come back."] : ["Billing stops and paid features are unavailable while paused.", "Data is kept. The business can still sign in."],
    reason: { placeholder: "Recorded in the audit log" },
    onConfirm: ({ note }) => {
      change(subId, (s) => {
        if (paused) {
          Object.assign(s, { status: "active", endedAt: null, currentPeriodStart: nowIso(), currentPeriodEnd: addDays(nowIso(), s.interval === "annual" ? 365 : 30) });
          return { type: "Resumed", detail: "Billing restarted" };
        }
        Object.assign(s, { status: "paused", endedAt: nowIso() });
        return { type: "Paused", detail: note };
      }, { action: paused ? "subscription.resumed" : "subscription.paused", reason: note });
      toast(paused ? "Subscription resumed" : "Subscription paused");
    },
  });
}

/** The actions that make sense for a subscription in its current state. */
export function subscriptionActions(sub) {
  const ended = ["canceled", "expired"].includes(sub.status);
  const permission = "subscriptions.manage";
  return [
    { label: ended ? "Start new subscription" : "Change plan", icon: "arrow-up-down", permission, onSelect: () => changePlan(sub.id) },
    (sub.status === "trialing" || sub.status === "expired") && { label: sub.status === "expired" ? "Reopen trial" : "Extend trial", icon: "hourglass", permission, onSelect: () => extendTrial(sub.id) },
    (sub.status === "active" || sub.status === "paused") && { label: sub.status === "paused" ? "Resume" : "Pause", icon: sub.status === "paused" ? "play" : "pause", permission, onSelect: () => togglePause(sub.id) },
    sub.cancelAtPeriodEnd && { label: "Keep subscription", icon: "undo-2", permission, onSelect: () => keepSubscription(sub.id) },
    !ended && !sub.cancelAtPeriodEnd && { label: "Cancel subscription", icon: "circle-x", danger: true, permission, onSelect: () => cancelSubscription(sub.id) },
  ].filter(Boolean);
}
