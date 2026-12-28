"use client";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { LucideIcon } from "lucide-react";
import { Building2, ChevronRight, CircleCheck, Cpu, History, Hourglass, TriangleAlert, Wallet } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { type ReactNode, useState } from "react";
import { ChartPanel } from "../../components/chart-panel";
import { components, incidentStates, states } from "../../components/health-state";
import { ExportButton } from "../../components/table/data-table";
import { datePresets } from "../../components/table/view";
import { Badge, Callout, ErrorState, Icon, Loading, type Metric, Metrics, PageHeader, Panel, Person, RefreshFailure, Skeleton, State } from "../../components/ui";
import { type Schema, api } from "../../lib/api";
import { actionLabel, clock, date, money, moneyShort, monthName, number, percent, plural, relative } from "../../lib/format";
import { entryResults } from "../audit/public";
import { SubscriptionBadge } from "../businesses/public";
import { Page, type Session, useSession } from "../shell/public";
import { type OverviewRange, rangeFrom, rangeQuery } from "./range";

type Overview = Schema["OperatorOverview"];
type Compared = Schema["OperatorComparedFigure"];
interface PartProps {
  overview: Overview | undefined;
}
const REFRESH_MS = 5 * 60_000;

/** The whole platform on one page: how it does, what needs somebody, and what just happened. */
export function OverviewPage() {
  return (
    <Page title="Overview">
      <PlatformOverview />
    </Page>
  );
}

function PlatformOverview() {
  const search = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const { can } = useSession();
  const range = rangeFrom(search);
  const query = useQuery({
    queryKey: ["overview", range.from, range.to],
    queryFn: ({ signal }) => api<Schema["OperatorOverviewResponse"]>("GET", `overview?from=${range.from}&to=${range.to}`, { signal }),
    enabled: !range.problem,
    placeholderData: keepPreviousData,
    refetchInterval: REFRESH_MS,
  });
  const overview = query.data?.data;
  const parts = partsOf(can);
  const compared = overview && !query.isPlaceholderData ? `${days(overview.range.from, overview.range.to)}, compared with ${days(overview.range.comparedFrom, overview.range.comparedTo)}. As of ${clock(overview.generatedAt)} UTC.` : "Customers, revenue and what needs a decision.";
  return (
    <>
      <PageHeader
        title="Overview"
        description={compared}
        actions={
          <>
            <RangeControl range={range} onChange={(next) => router.replace(pathname + rangeQuery(next), { scroll: false })} />
            {parts.figures && <ExportButton label="Export summary" small={false} path="overview" name="platform-summary" query={new URLSearchParams({ from: range.from, to: range.to })} disabled={!overview || Boolean(range.problem)} />}
          </>
        }
      />
      {range.problem && <Callout tone="danger">{range.problem}</Callout>}
      {query.isError && overview && <RefreshFailure what="This page" error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />}
      {!overview && query.isError ? (
        <div className="panel">
          <ErrorState error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />
        </div>
      ) : !overview && range.problem ? null : (
        <div className="stack-lg" aria-busy={query.isPlaceholderData}>
          {parts.figures && <Metrics label="Platform in numbers" items={metricsOf(can, overview, range)} />}
          <Row wide>{[parts.revenue && <Revenue key="revenue" overview={overview} />, parts.attention && <Attention key="attention" overview={overview} />]}</Row>
          <Row>{[parts.businesses && <Growth key="growth" overview={overview} />, parts.subscriptions && <Plans key="plans" overview={overview} />, parts.health && <HealthList key="health" overview={overview} />]}</Row>
          <Row wide>{[parts.businesses && <Registrations key="registrations" overview={overview} />, parts.audit && <Actions key="actions" overview={overview} />]}</Row>
          {!Object.values(parts).some(Boolean) && (
            <div className="panel">
              <State icon={CircleCheck} title="Nothing to show for your role">
                The menu holds the pages your role includes.
              </State>
            </div>
          )}
        </div>
      )}
    </>
  );
}

/** Which parts the role has, known before the first answer so that nothing appears that then goes away. */
function partsOf(can: Session["can"]) {
  const [businesses, subscriptions, revenue, health, audit] = [can("businesses.view"), can("subscriptions.view"), can("billing.view"), can("operations.view"), can("audit.view")];
  return { figures: businesses || subscriptions || revenue || can("users.view"), attention: health || subscriptions, businesses, subscriptions, revenue, health, audit };
}
const days = (from: string, to: string) => (from === to ? date(from) : `${date(from)} to ${date(to)}`);

/** Parts beside each other, as many as there are: a role that sees fewer gets no hole. */
function Row({ children, wide = false }: { children: ReadonlyArray<ReactNode>; wide?: boolean }) {
  const shown = children.filter(Boolean);
  if (shown.length === 0) return null;
  const columns = shown.length === 1 ? "" : wide ? "cols-main" : `cols-${shown.length}`;
  return <div className={`grid align-start ${columns}`}>{shown}</div>;
}

function RangeControl({ range, onChange }: { range: OverviewRange; onChange: (range: Pick<OverviewRange, "date" | "from" | "to">) => void }) {
  return (
    <span className="daterange">
      <select className="select" aria-label="Days shown" value={range.date} onChange={(event) => onChange({ ...range, date: event.target.value })}>
        {datePresets.map(({ value, label }) => (
          <option key={value} value={value}>
            {label.charAt(0).toUpperCase() + label.slice(1)}
          </option>
        ))}
        <option value="custom">Own dates</option>
      </select>
      {range.date === "custom" && (
        <>
          <input className="input" type="date" aria-label="From" value={range.from} max={range.to} onChange={(event) => event.target.value && onChange({ ...range, from: event.target.value })} />
          <span className="muted">to</span>
          <input className="input" type="date" aria-label="To" value={range.to} min={range.from} onChange={(event) => event.target.value && onChange({ ...range, to: event.target.value })} />
        </>
      )}
    </span>
  );
}

const signed = (change: number, format: (value: number) => string) => `${change > 0 ? "+" : "−"}${format(Math.abs(change))}`;
/** The figure and how it changed. A time that nobody measured is not compared. */
function compare(figure: Compared | undefined, since: string, format: (value: number) => string = number): Pick<Metric, "value" | "trend" | "hint"> {
  if (!figure) return { value: undefined };
  const { value, before } = figure;
  if (value === null) return { value, hint: "Not measured" };
  if (before === null) return { value: format(value), hint: "Not measured before" };
  if (value === before) return { value: format(value), hint: `No change ${since}` };
  return { value: format(value), trend: { up: value > before, text: signed(value - before, format) }, hint: since };
}

function metricsOf(can: Session["can"], overview: Overview | undefined, range: OverviewRange): Metric[] {
  const { businesses, subscriptions, revenue, users } = overview ?? {};
  const inPeriod = "in period";
  const onBefore = "on prior period";
  const list = (path: string) => (can("businesses.view") ? path : undefined);
  const items: Metric[] = [];
  if (can("businesses.view")) {
    items.push(
      { label: "Total businesses", href: "/businesses", ...compare(businesses?.total, inPeriod) },
      { label: "Active businesses", href: "/businesses?sort=-activity", ...compare(businesses?.active, onBefore) },
    );
  }
  if (can("subscriptions.view")) {
    items.push(
      { label: "Active subscriptions", href: list("/businesses?subscription=ACTIVE,CANCELING"), ...compare(subscriptions?.active, inPeriod) },
      { label: "Trials", href: list("/businesses?subscription=TRIALING"), ...compare(subscriptions?.trialing, inPeriod) },
    );
  }
  if (can("billing.view")) {
    if (!revenue) items.push({ label: "MRR", value: undefined });
    else if (revenue.currencies.length === 0) items.push({ label: "MRR", value: "—", hint: "Nothing paid yet" });
    else for (const { currency, mrr } of revenue.currencies) items.push({ label: revenue.currencies.length > 1 ? `MRR in ${currency}` : "MRR", ...compare(mrr, inPeriod, (value) => money(value, currency)) });
  }
  if (can("users.view")) items.push({ label: "Active users", href: "/users", value: users?.active, hint: users && (users.active === null ? "Known only up to today" : `of ${number(users.total)}`) });
  if (can("businesses.view")) items.push({ label: "New registrations", href: `/businesses?date=custom&from=${range.from}&to=${range.to}`, ...compare(businesses?.registered, onBefore) });
  return items;
}

const Lines = () => (
  <div className="panel-body">
    <Loading>
      {[82, 64, 76, 58, 70].map((width) => (
        <Skeleton key={width} width={`${width}%`} height={20} />
      ))}
    </Loading>
  </div>
);
const monthTimes = (months: ReadonlyArray<{ month: string }> | undefined) => (months ?? []).map(({ month }) => monthName(month));

function Revenue({ overview }: PartProps) {
  const currencies = overview?.revenue?.currencies;
  const [chosen, setChosen] = useState<string>();
  const shown = currencies?.find(({ currency }) => currency === chosen) ?? currencies?.[0];
  const currency = shown?.currency ?? "USD";
  return (
    <ChartPanel
      title="Monthly recurring revenue"
      description="Paid subscriptions at the end of each month, with add-ons and after coupons. The last point is now."
      series={currencies && (shown ? [{ label: "MRR", values: shown.months.map(({ mrrMinor }) => mrrMinor) }] : [])}
      times={monthTimes(shown?.months)}
      period="last 12 months"
      timeLabel="Month"
      format={(value) => money(value, currency)}
      axis={(value) => moneyShort(value, currency)}
      atLeast={100}
      empty={{ title: "No revenue yet", text: "The chart starts with the first paid subscription." }}
      actions={
        currencies &&
        currencies.length > 1 && (
          <fieldset className="segmented">
            <legend className="sr-only">Currency</legend>
            {currencies.map((one) => (
              <button key={one.currency} type="button" aria-pressed={one === shown} onClick={() => setChosen(one.currency)}>
                {one.currency}
              </button>
            ))}
          </fieldset>
        )
      }
    />
  );
}

interface Alert {
  key: string;
  icon: LucideIcon;
  tone: "danger" | "warning" | "info";
  title: string;
  detail: string;
  href?: string | undefined;
}
function alertsOf({ attention, revenue }: Overview, can: Session["can"]): Alert[] {
  const list = (subscription: string) => (can("businesses.view") ? `/businesses?subscription=${subscription}` : undefined);
  const atRisk = (revenue?.currencies ?? []).filter(({ pastDueMinor }) => pastDueMinor > 0).map(({ pastDueMinor, currency }) => money(pastDueMinor, currency));
  const alerts: Alert[] = (attention.incidents ?? []).map(({ id, title, component, status, startedAt }) => ({
    key: id, icon: TriangleAlert, tone: "danger", title, detail: `${components[component].label} · ${incidentStates[status].label} · began ${relative(startedAt)}`, href: `/health?incident=${id}`,
  }));
  if (attention.deadJobs === null) alerts.push({ key: "jobs", icon: Cpu, tone: "warning", title: "Background jobs could not be read", detail: "The queues did not answer", href: "/jobs" });
  if (attention.deadJobs) alerts.push({ key: "jobs", icon: Cpu, tone: "danger", title: plural(attention.deadJobs, "dead job"), detail: "Failed at every attempt", href: "/jobs?status=dead" });
  if (attention.pastDue) alerts.push({ key: "past-due", icon: Wallet, tone: "warning", title: plural(attention.pastDue, "past-due subscription"), detail: atRisk.length ? `${atRisk.join(" and ")} a month at risk` : "The last payment failed", href: list("PAST_DUE") });
  if (attention.trialsEnding) alerts.push({ key: "trials", icon: Hourglass, tone: "info", title: `${plural(attention.trialsEnding, "trial")} ${attention.trialsEnding === 1 ? "ends" : "end"} within 3 days`, detail: "Read-only afterwards, unless they choose a plan", href: list("TRIALING") });
  return alerts;
}

function Attention({ overview }: PartProps) {
  const { can } = useSession();
  const alerts = overview && alertsOf(overview, can);
  return (
    <Panel title="Needs attention" flush {...(alerts && alerts.length > 0 && { actions: <Badge tone="warning">{number(alerts.length)}</Badge> })}>
      {!alerts ? (
        <Lines />
      ) : alerts.length === 0 ? (
        <State icon={CircleCheck} title="Nothing needs attention" />
      ) : (
        <ul className="list">
          {alerts.map(({ key, icon, tone, title, detail, href }) => {
            const body = (
              <>
                <span className="alert-icon" data-tone={tone}>
                  <Icon of={icon} />
                </span>
                <span className="grow">
                  <span className="medium">{title}</span>
                  <span className="xsmall muted block">{detail}</span>
                </span>
              </>
            );
            return (
              <li key={key}>
                {href ? (
                  <Link className="row-link" href={href}>
                    {body}
                    <Icon of={ChevronRight} className="muted" />
                  </Link>
                ) : (
                  body
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

function Growth({ overview }: PartProps) {
  const months = overview?.businesses?.months;
  return (
    <ChartPanel
      title="Business growth"
      description="Registered and erased, by month."
      series={
        months && [
          { label: "Gained", values: months.map(({ gained }) => gained) },
          { label: "Lost", values: months.map(({ lost }) => lost) },
        ]
      }
      times={monthTimes(months)}
      period="last 12 months"
      timeLabel="Month"
      format={number}
      atLeast={4}
      kind="bar"
      empty={{ title: "No businesses yet", text: "The chart starts with the first registration." }}
    />
  );
}

function Plans({ overview }: PartProps) {
  const plans = overview?.subscriptions?.plans.map((plan) => ({ ...plan, count: plan.active + plan.trialing + plan.pastDue }));
  const revenue = overview?.revenue;
  const most = Math.max(1, ...(plans ?? []).map(({ count }) => count));
  return (
    <Panel title="Subscriptions by plan" description="As they are now." flush>
      {!plans ? (
        <Lines />
      ) : plans.length === 0 ? (
        <State icon={Wallet} title="No subscriptions yet">
          Plans appear here with their first business.
        </State>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">Plan</th>
                <th scope="col" className="col-num">
                  All
                </th>
                <th scope="col" className="col-num">
                  Trials
                </th>
                {revenue && (
                  <th scope="col" className="col-num">
                    MRR
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {plans.map(({ code, name, count, trialing }) => {
                const paid = revenue?.plans.find((plan) => plan.code === code);
                return (
                  <tr key={code}>
                    <td className="plan-name">
                      {name}
                      <div className="bar" aria-hidden="true">
                        <span style={{ width: `${Math.round((count / most) * 100)}%` }} />
                      </div>
                    </td>
                    <td className="col-num">{number(count)}</td>
                    <td className="col-num">{number(trialing)}</td>
                    {revenue && <td className="col-num">{paid ? money(paid.mrrMinor, paid.currency) : <span className="muted">—</span>}</td>}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

function HealthList({ overview }: PartProps) {
  const health = overview?.health;
  return (
    <Panel title="System health" flush {...(health && { actions: <Badge tone={states[health.status].tone} icon={states[health.status].icon}>{states[health.status].label}</Badge> })} footer={<Link className="small" href="/health">Open system health</Link>}>
      {!health ? (
        <Lines />
      ) : (
        <ul className="list compact">
          {health.components.map(({ id, state, availability }) => (
            <li key={id}>
              <span className="dot" data-tone={states[state].tone} />
              <span className="grow truncate">{components[id].label}</span>
              <span className="xsmall muted nowrap">{state === "OPERATIONAL" && availability !== null ? `${percent(availability)} uptime` : states[state].label}</span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function Registrations({ overview }: PartProps) {
  const router = useRouter();
  const rows = overview?.latestBusinesses;
  return (
    <Panel title="Latest registrations" flush actions={<Link className="small" href="/businesses?sort=-registered">All businesses</Link>}>
      {!rows ? (
        <Lines />
      ) : rows.length === 0 ? (
        <State icon={Building2} title="No businesses yet">
          The newest six appear here.
        </State>
      ) : (
        <div className="table-wrap">
          <table className="table stack-table">
            <thead>
              <tr>
                {["Business", "Plan", "Subscription", "Registered"].map((name) => (
                  <th key={name} scope="col">
                    {name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map(({ id, name, owner, planName, subscription, registeredAt }) => (
                <tr key={id} data-href={`/businesses/${id}`} onClick={(event) => !(event.target as Element).closest("a") && router.push(`/businesses/${id}`)}>
                  <td className="cell-primary max-md">
                    <Link href={`/businesses/${id}`}>
                      <Person square name={name} detail={owner?.email ?? "No active Owner"} />
                    </Link>
                  </td>
                  <td data-label="Plan" className="nowrap">{planName ?? <span className="muted">—</span>}</td>
                  <td data-label="Subscription">
                    <SubscriptionBadge state={subscription} />
                  </td>
                  <td data-label="Registered" className="nowrap">
                    {relative(registeredAt)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

function Actions({ overview }: PartProps) {
  const rows = overview?.latestActions;
  return (
    <Panel title="Latest administrator actions" flush actions={<Link className="small" href="/audit">Audit log</Link>}>
      {!rows ? (
        <Lines />
      ) : rows.length === 0 ? (
        <State icon={History} title="Nothing yet">
          What administrators do appears here.
        </State>
      ) : (
        <ul className="list">
          {rows.map(({ id, operatorName, action, result, subject, occurredAt }) => (
            <li key={id}>
              <span className="grow">
                <span className="medium">{operatorName}</span> <span className="secondary">{actionLabel(action)}</span>{" "}
                {result !== "SUCCESS" && (
                  <Badge tone={entryResults[result].tone} icon={entryResults[result].icon}>
                    {entryResults[result].label}
                  </Badge>
                )}
                <span className="xsmall muted block truncate">
                  {subject && `${subject} · `}
                  {relative(occurredAt)}
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
