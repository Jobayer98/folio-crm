/** Subscriptions: what each business is paying for, separate from whether the business is active. */
import { openMenu } from "../components/overlays.js";
import { dataTable, presetFilters } from "../components/table.js";
import { badge, button, callout, identity, kv, metricStrip, notFoundState, pageHeader, panel, statusBadge, statusOptions, timeline } from "../components/ui.js";
import { discountFor, periodPrice } from "../data/billing.js";
import { ADDONS } from "../data/catalog.js";
import { business, coupon, invoicesOf, mrrOf, ownerOf, plan, planLabel, subscription, totalMrr, transactionsOf } from "../selectors.js";
import { store } from "../store.js";
import { date, dateTime, daysBetween, money, now, number, relative, sentence } from "../utils/format.js";
import { html } from "../utils/html.js";
import { cancelScheduledChange, subscriptionActions } from "./shared/subscription-actions.js";

const periodEnd = (s) => {
  if (s.status === "trialing") return { label: "Trial ends", value: s.trialEndsAt };
  if (s.status === "canceled") return { label: "Ended", value: s.endedAt };
  if (s.status === "expired") return { label: "Trial expired", value: s.endedAt };
  if (s.status === "paused") return { label: "Paused", value: s.endedAt };
  return { label: s.cancelAtPeriodEnd ? "Ends" : "Renews", value: s.currentPeriodEnd };
};

export function subscriptionsPage({ query }) {
  const rows = store.state.subscriptions.map((s) => ({ ...s, business: business(s.businessId), planName: plan(s.planId).name, mrr: mrrOf(s), next: periodEnd(s) }));
  const count = (status) => rows.filter((r) => r.status === status).length;
  const config = {
    id: "subscriptions",
    label: "Subscriptions",
    rows,
    exportName: "subscriptions",
    defaultSort: { key: "mrr", dir: "desc" },
    search: { placeholder: "Search business or subscription", text: (r) => `${r.business.name} ${r.id}` },
    filters: [
      { key: "status", label: "Status", options: statusOptions("subscription"), value: (r) => r.status },
      { key: "plan", label: "Plan", options: store.state.plans.filter((p) => rows.some((r) => r.planId === p.id)).map((p) => [p.id, p.name]), value: (r) => r.planId },
      { key: "interval", label: "Interval", options: [["monthly", "Monthly"], ["annual", "Annual"]], value: (r) => r.interval },
    ],
    rowHref: (r) => `#/subscriptions/${r.id}`,
    rowName: (r) => r.business.name,
    columns: [
      { key: "business", label: "Business", hideable: false, sort: (r) => r.business.name, csv: (r) => r.business.name, render: (r) => identity(r.business.name, r.id, { href: `#/subscriptions/${r.id}`, square: true }) },
      { key: "plan", label: "Plan", sort: (r) => r.planName, csv: (r) => `${r.planName} v${r.planVersion}`, render: (r) => html`<span class="nowrap">${r.planName} <span class="muted">v${r.planVersion}</span></span>` },
      { key: "interval", label: "Interval", sort: (r) => r.interval, csv: (r) => r.interval, render: (r) => sentence(r.interval) },
      { key: "status", label: "Subscription", sort: (r) => r.status, csv: (r) => r.status, render: (r) => html`<span class="row nowrap">${statusBadge("subscription", r.status)}${r.cancelAtPeriodEnd ? badge("Ending", "warning") : ""}</span>` },
      { key: "mrr", label: "MRR", num: true, sort: (r) => r.mrr, csv: (r) => r.mrr.toFixed(2), render: (r) => money(r.mrr) },
      { key: "next", label: "Next date", sort: (r) => r.next.value, csv: (r) => `${r.next.label} ${r.next.value?.slice(0, 10)}`, render: (r) => html`<span class="nowrap">${r.next.label} ${date(r.next.value)}</span>` },
      { key: "bizStatus", label: "Business status", sort: (r) => r.business.status, csv: (r) => r.business.status, render: (r) => statusBadge("business", r.business.status) },
    ],
    rowActions: (r) => [{ label: "View subscription", icon: "arrow-right", href: `#/subscriptions/${r.id}` }, { label: "View business", icon: "building-2", href: `#/businesses/${r.businessId}` }, "separator", ...subscriptionActions(r)],
  };
  presetFilters(config.id, config, query);
  const table = dataTable(config);

  return {
    title: "Subscriptions",
    crumbs: [["Subscriptions"]],
    html: html`${pageHeader({ title: "Subscriptions", description: "Subscription status describes the billing agreement. It does not suspend or restore a business." })}
      ${metricStrip([
        { label: "MRR", value: money(totalMrr()), hint: "Active and past due" },
        { label: "Active", value: number(count("active")), href: "#/subscriptions?status=active" },
        { label: "Trialing", value: number(count("trialing")), href: "#/subscriptions?status=trialing" },
        { label: "Past due", value: number(count("past_due")), href: "#/subscriptions?status=past_due" },
        { label: "Paused", value: number(count("paused")), href: "#/subscriptions?status=paused" },
        { label: "Canceled / expired", value: number(count("canceled") + count("expired")), href: "#/subscriptions?status=canceled,expired" },
      ])}
      ${table.html}`,
    mount: table.mount,
  };
}

export function subscriptionDetailPage({ params }) {
  const sub = subscription(params.id);
  if (!sub) return { title: "Subscription not found", crumbs: [["Subscriptions", "#/subscriptions"], ["Not found"]], html: notFoundState("Subscription", "#/subscriptions") };
  const b = business(sub.businessId);
  const code = coupon(sub.couponCode);
  const live = ["active", "past_due", "trialing"].includes(sub.status);
  const nextStart = sub.status === "trialing" ? sub.trialEndsAt : sub.currentPeriodEnd;
  const months = sub.paidStartAt ? Math.max(0, Math.round(daysBetween(sub.paidStartAt, nextStart) / 30.44)) : 0;
  const price = periodPrice(store.state.plans, sub);
  const discount = discountFor(code, price, months);
  const lastPayment = transactionsOf(b.id).filter((t) => t.status !== "failed").at(-1);
  const open = invoicesOf(b.id).filter((i) => i.status === "open");
  const actions = subscriptionActions(sub);

  return {
    title: `${b.name} subscription`,
    crumbs: [["Subscriptions", "#/subscriptions"], [b.name]],
    html: html`${pageHeader({
      title: `${b.name}`,
      badges: statusBadge("subscription", sub.status),
      description: `${planLabel(sub)}, billed ${sub.interval === "annual" ? "annually" : "monthly"}. ${sub.id}`,
      actions: html`${button({ label: "View business", icon: "building-2", href: `#/businesses/${b.id}` })}${button({ label: "Manage subscription", icon: "chevron-down", variant: "primary", action: "manage", permission: "subscriptions.manage", attrs: 'aria-haspopup="menu" aria-expanded="false"' })}`,
    })}
      ${sub.pendingChange ? callout("info", "calendar", html`<strong>Downgrade scheduled.</strong> <span class="secondary">Moves to ${plan(sub.pendingChange.planId).name} v${sub.pendingChange.planVersion} on ${date(sub.pendingChange.effectiveAt)}.</span>`, button({ label: "Remove change", size: "sm", action: "remove-change", permission: "subscriptions.manage" })) : ""}
      ${sub.cancelAtPeriodEnd ? callout("warning", "circle-x", html`<strong>Ends on ${date(sub.currentPeriodEnd)}.</strong> <span class="secondary">It will not renew.</span>`) : ""}
      ${open.length ? callout("warning", "triangle-alert", html`<strong>${open.length === 1 ? "An invoice is" : `${open.length} invoices are`} unpaid.</strong> <span class="secondary">${money(open.reduce((t, i) => t + i.amount, 0), { cents: true })} outstanding.</span>`, button({ label: "View invoice", size: "sm", href: `#/billing/invoices/${open.at(-1).id}` })) : ""}
      <div class="grid cols-main align-start">
        <div class="stack">
          ${panel({ title: "Summary", body: kv([
            ["Business", html`<a href="#/businesses/${b.id}">${b.name}</a>`], ["Billing contact", html`${ownerOf(b.id).name} <span class="muted">${ownerOf(b.id).email}</span>`],
            ["Plan version", html`<a href="#/plans/${sub.planId}">${planLabel(sub)}</a>`], ["Subscription status", statusBadge("subscription", sub.status)], ["Business status", statusBadge("business", b.status)],
            ["Add-ons", sub.addons.map((id) => ADDONS.find((a) => a.id === id).name).join(", ") || "None"],
            ["Coupon", code ? html`<a href="#/coupons/${code.id}">${code.code}</a>` : "None"], ["Started", date(sub.createdAt)], ["MRR", money(mrrOf(sub), { cents: true })],
          ]) })}
          ${panel({ title: "Renewal", body: live && !sub.cancelAtPeriodEnd ? kv([
            [sub.status === "trialing" ? "First charge" : "Next renewal", html`${date(nextStart)} <span class="muted">${relative(nextStart)}</span>`],
            ["Amount", html`${money(price - discount, { cents: true })}${discount ? html` <span class="muted">(${money(price, { cents: true })} less ${money(discount, { cents: true })} coupon)</span>` : ""}`],
            ["Payment method", lastPayment?.method ?? (sub.status === "trialing" ? "None added yet" : "—")],
            ["Current period", `${date(sub.currentPeriodStart)} to ${date(sub.currentPeriodEnd)}`],
          ]) : html`<p class="small secondary">${sub.cancelAtPeriodEnd ? "No renewal: cancellation is scheduled." : "No renewal is scheduled while the subscription is " + sentence(sub.status).toLowerCase() + "."}</p>${now() < new Date(sub.currentPeriodEnd) && sub.status === "canceled" ? html`<p class="small muted">Paid until ${date(sub.currentPeriodEnd)}.</p>` : ""}` })}
        </div>
        ${panel({ title: "Timeline", body: timeline([...sub.events].sort((a, z) => z.at.localeCompare(a.at)).map((e) => ({
          icon: /fail|past due/i.test(e.type) ? "triangle-alert" : /cancel|expired/i.test(e.type) ? "circle-x" : /upgrade|downgrade|change/i.test(e.type) ? "arrow-up-down" : "repeat",
          tone: /fail|past due/i.test(e.type) ? "warning" : /active|recovered|resumed|restarted/i.test(e.type) ? "success" : "neutral",
          title: e.type, meta: `${dateTime(e.at)} · ${e.actor}`, body: html`<div class="small secondary">${e.detail}</div>`,
        }))) })}
      </div>`,
    actions: {
      manage: (_arg, node) => openMenu(node, actions, { label: "Manage subscription" }),
      "remove-change": () => cancelScheduledChange(sub.id),
    },
  };
}
