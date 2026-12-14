/** Overview: what needs attention, how the platform is doing, and what just happened. */
import { chart } from "../components/charts.js";
import { rangeBounds, rangeControl } from "../components/daterange.js";
import { toast } from "../components/overlays.js";
import { badge, button, emptyState, icon, identity, metricStrip, pageHeader, panel, statusBadge } from "../components/ui.js";
import { alerts, business, monthlySeries, mrrOf, plan, subscriptionOf, systemStatus, totalMrr } from "../selectors.js";
import { store } from "../store.js";
import { downloadCsv } from "../utils/dom.js";
import { money, monthLabel, number, relative, sentence } from "../utils/format.js";
import { html } from "../utils/html.js";

const change = (current, previous) => (current === previous ? null : { up: current > previous, good: current > previous, text: `${current > previous ? "+" : ""}${number(current - previous)}` });

export function overviewPage() {
  const s = store.state;
  const range = rangeBounds("overview", "30");
  const series = monthlySeries(12);
  const registered = s.businesses.filter((b) => range.contains(b.registeredAt));
  const registeredBefore = s.businesses.filter((b) => range.before(b.registeredAt)).length;
  const activeUsers = s.users.filter((u) => range.contains(u.lastActiveAt)).length;
  const activeBusinesses = s.businesses.filter((b) => b.status === "active" && range.contains(b.lastActivityAt)).length;
  const subs = (status) => s.subscriptions.filter((x) => x.status === status).length;
  const previousMrr = series.at(-2).mrr;
  const mrrChange = previousMrr ? ((totalMrr() - previousMrr) / previousMrr) * 100 : 0;

  const metrics = [
    { label: "Total businesses", value: number(s.businesses.length), href: "#/businesses", trend: change(s.businesses.length, s.businesses.length - registered.length), hint: registered.length ? " in period" : "No change in period" },
    { label: "Active businesses", value: number(activeBusinesses), href: "#/businesses", hint: `Signed in, ${range.label}` },
    { label: "Active subscriptions", value: number(subs("active")), href: "#/subscriptions?status=active", hint: `${subs("past_due")} past due` },
    { label: "Trial businesses", value: number(subs("trialing")), href: "#/subscriptions?status=trialing", hint: "Not yet paying" },
    { label: "MRR", value: money(totalMrr()), href: "#/billing", trend: { up: mrrChange >= 0, good: mrrChange >= 0, text: `${mrrChange >= 0 ? "+" : ""}${mrrChange.toFixed(1)}%` }, hint: " on last month" },
    { label: "Active users", value: number(activeUsers), href: "#/users", hint: `of ${number(s.users.length)}, ${range.label}` },
    { label: "New registrations", value: number(registered.length), href: "#/businesses", trend: change(registered.length, registeredBefore), hint: " on prior period" },
  ];

  const attention = alerts().filter((a) => store.can(a.permission));
  const status = systemStatus();
  const months = series.map((p) => monthLabel(p.at));

  const byPlan = s.plans.map((p) => {
    const own = s.subscriptions.filter((x) => x.planId === p.id && !["canceled", "expired"].includes(x.status));
    return { plan: p, count: own.length, paying: own.filter((x) => mrrOf(x) > 0).length, trials: own.filter((x) => x.status === "trialing").length, mrr: own.reduce((t, x) => t + mrrOf(x), 0) };
  }).filter((r) => r.count);
  const most = Math.max(...byPlan.map((r) => r.count));

  const recent = [...s.businesses].sort((a, b) => b.registeredAt.localeCompare(a.registeredAt)).slice(0, 6);
  const activity = s.audit.filter((e) => e.actorType === "admin" && e.action !== "admin.signed_in").slice(0, 6);

  const view = html`
    ${pageHeader({
      title: "Overview",
      description: "The whole platform: customers, revenue and anything that needs a decision.",
      actions: html`${rangeControl("overview", "30")}${button({ label: "Export summary", icon: "download", action: "export" })}`,
    })}
    ${metricStrip(metrics, "Platform metrics")}

    <div class="grid cols-main align-start">
      ${panel({
        title: "Monthly recurring revenue",
        description: "Active and past-due subscriptions, after coupons, at each month end. The last point is today.",
        body: chart({ type: "line", area: true, labels: months, series: [{ label: "MRR", data: series.map((p) => p.mrr) }], format: (n) => money(n), axis: (n) => (n >= 1000 ? `$${n / 1000}k` : `$${n}`), summary: `Monthly recurring revenue over 12 months, now ${money(totalMrr())}` }),
      })}
      ${panel({
        title: "Needs attention",
        actions: badge(String(attention.length), attention.length ? "warning" : "success"),
        flush: true,
        body: attention.length
          ? html`<ul class="list">${attention.map((a) => html`<li><a class="row-link" href="${a.href}"><span class="alert-icon" data-tone="${a.tone}">${icon(a.icon)}</span><span class="grow"><span class="medium">${a.title}</span><span class="xsmall muted block">${a.detail}</span></span>${icon("chevron-right", "muted")}</a></li>`)}</ul>`
          : emptyState({ icon: "circle-check", title: "Nothing needs you", text: "No alerts for your role right now." }),
      })}
    </div>

    <div class="grid cols-3 align-start overview-row">
      ${panel({
        title: "Business growth",
        description: "New and lost businesses per month",
        body: chart({ type: "bar", size: "sm", labels: months, series: [{ label: "New", data: series.map((p) => p.newBusinesses) }, { label: "Lost", data: series.map((p) => p.lost) }], summary: "New and lost businesses per month over 12 months" }),
      })}
      ${panel({
        title: "Subscription distribution",
        description: "Current subscriptions by plan",
        actions: html`<a class="small" href="#/subscriptions">All</a>`,
        body: html`<table class="table dist"><thead><tr><th scope="col">Plan</th><th scope="col" class="col-num">Subs</th><th scope="col" class="col-num">Trials</th><th scope="col" class="col-num">MRR</th></tr></thead><tbody>${byPlan.map((r) => html`<tr><td><a href="#/plans/${r.plan.id}">${r.plan.name}</a><div class="bar" aria-hidden="true"><span style="width:${Math.round((r.count / most) * 100)}%"></span></div></td><td class="col-num">${r.count}</td><td class="col-num">${r.trials}</td><td class="col-num">${money(r.mrr)}</td></tr>`)}</tbody></table>`,
        flush: true,
      })}
      ${panel({
        title: "System health",
        actions: badge(status.label, status.tone),
        flush: true,
        body: html`<ul class="list compact">${s.services.map((x) => html`<li><span class="dot" data-tone="${x.status === "operational" ? "success" : x.status === "degraded" ? "warning" : "danger"}"></span><span class="grow truncate">${x.name}</span><span class="xsmall muted nowrap">${x.status === "operational" ? `${x.uptime}% uptime` : sentence(x.status)}</span></li>`)}</ul>`,
        footer: html`<a class="small" href="#/health">Open system health</a>`,
      })}
    </div>

    <div class="grid cols-main align-start">
      ${panel({
        title: "Recent registrations",
        actions: html`<a class="small" href="#/businesses">All businesses</a>`,
        flush: true,
        body: html`<div class="table-wrap"><table class="table stack-table"><thead><tr><th scope="col">Business</th><th scope="col">Plan</th><th scope="col">Subscription</th><th scope="col">Registered</th></tr></thead><tbody>${recent.map((b) => {
          const sub = subscriptionOf(b.id);
          return html`<tr><td class="cell-primary max-md">${identity(b.name, b.industry, { href: `#/businesses/${b.id}`, square: true })}</td><td data-label="Plan">${plan(sub.planId).name}</td><td data-label="Subscription">${statusBadge("subscription", sub.status)}</td><td data-label="Registered" class="nowrap">${relative(b.registeredAt)}</td></tr>`;
        })}</tbody></table></div>`,
      })}
      ${panel({
        title: "Recent admin activity",
        actions: store.can("audit.view") ? html`<a class="small" href="#/audit">Audit log</a>` : "",
        flush: true,
        body: html`<ul class="list">${activity.map((e) => html`<li><span class="grow"><span class="medium">${e.actorName}</span> <span class="secondary">${sentence(e.action.replace(".", ": "))}</span>${e.result === "success" ? "" : html` ${statusBadge("result", e.result)}`}<span class="xsmall muted block truncate">${e.businessId ? business(e.businessId)?.name : e.resourceId} · ${relative(e.at)}</span></span></li>`)}</ul>`,
      })}
    </div>`;

  return {
    title: "Overview",
    crumbs: [["Overview"]],
    html: view,
    actions: {
      export: () => {
        if (store.prefs.fail) return toast("Export failed", { tone: "danger", detail: "The file was not created." });
        downloadCsv("platform-summary.csv", [["Metric", "Value", "Period"], ...metrics.map((m) => [m.label, m.value, range.label])]);
        return toast("Summary exported", { detail: "platform-summary.csv" });
      },
    },
  };
}
