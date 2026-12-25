"use client";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChartLine, ChevronRight, CircleCheck, CircleHelp, RotateCw, Table2 } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { LineChart, type Series } from "../../components/line-chart";
import { Drawer, useToast } from "../../components/overlays";
import { Badge, Button, Callout, ErrorState, Icon, KeyValues, Loading, Metrics, NotFoundState, PageHeader, Panel, RefreshFailure, Skeleton, State, Timeline } from "../../components/ui";
import { ApiFailure, type Schema, api, failureText } from "../../lib/api";
import { clock, date, dateTime, duration, milliseconds, number, percent, plural, relative, shortDay } from "../../lib/format";
import { Page, useSession } from "../shell/public";
import { type Component, type Health, type Incident, components, incidentStates, reasonText, states } from "./data";

const ranges = [
  { value: "24h", label: "24 hours" },
  { value: "7d", label: "7 days" },
  { value: "30d", label: "30 days" },
] as const;

/** Is anything broken, since when, and what was done about it. */
export function HealthPage() {
  return (
    <Page title="System Health" permission="operations.view">
      <SystemHealth />
    </Page>
  );
}

function SystemHealth() {
  const search = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const range = ranges.find(({ value }) => value === search.get("range")) ?? ranges[0];
  const incidentId = search.get("incident");
  const go = (change: Record<string, string | null>, { replace = false } = {}) => {
    const next = new URLSearchParams(search);
    for (const [name, value] of Object.entries(change)) value ? next.set(name, value) : next.delete(name);
    router[replace ? "replace" : "push"](next.size ? `${pathname}?${next}` : pathname, { scroll: false });
  };
  const query = useQuery({
    queryKey: ["health", range.value],
    queryFn: ({ signal }) => api<Schema["OperatorHealthResponse"]>("GET", `health?range=${range.value}`, { signal }),
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  });
  const health = query.data?.data;
  const openIncident = (id: string) => go({ incident: id });
  return (
    <>
      <PageHeader
        title="System Health"
        description={health ? (health.checkedAt ? `Last checked ${relative(health.checkedAt)}, at ${clock(health.checkedAt)} UTC.` : "Nothing has been checked yet.") : "Checked every five minutes."}
        actions={
          <>
            <fieldset className="segmented">
              <legend className="sr-only">Time shown</legend>
              {ranges.map(({ value, label }) => (
                <button key={value} type="button" aria-pressed={value === range.value} onClick={() => go({ range: value === "24h" ? null : value }, { replace: true })}>
                  {label}
                </button>
              ))}
            </fieldset>
            <RunChecks />
          </>
        }
      />
      {query.isError && health && <RefreshFailure what="This page" error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />}
      {!health && query.isError ? (
        <div className="panel">
          <ErrorState error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />
        </div>
      ) : (
        <>
          {health && <Verdict health={health} openIncident={openIncident} />}
          <Figures metrics={health?.metrics} />
          <div className="grid cols-2" aria-busy={query.isPlaceholderData}>
            <Latency health={health} />
            <ErrorRate health={health} />
          </div>
          <Components list={health?.components} />
        </>
      )}
      <Incidents openIncident={openIncident} />
      <Drawer open={incidentId !== null} onOpenChange={() => go({ incident: null })} title="Incident">
        {incidentId && <IncidentDetails id={incidentId} back={`${pathname}${range.value === "24h" ? "" : `?range=${range.value}`}`} />}
      </Drawer>
    </>
  );
}

function RunChecks() {
  const { can } = useSession();
  const client = useQueryClient();
  const toast = useToast();
  const [pending, setPending] = useState(false);
  if (!can("operations.manage")) return null;
  async function run() {
    setPending(true);
    try {
      await api("POST", "health/checks");
      await Promise.all([client.invalidateQueries({ queryKey: ["health"] }), client.invalidateQueries({ queryKey: ["incidents"] })]);
      toast("Checks finished", { detail: "Email delivery is checked by the workers every five minutes." });
    } catch (error) {
      toast("The checks did not run", { tone: "danger", detail: failureText(error) });
    } finally {
      setPending(false);
    }
  }
  return (
    <Button icon={RotateCw} onClick={run} pending={pending} pendingLabel="Checking…">
      Run checks
    </Button>
  );
}

const named = (list: readonly Component[], state: Component["state"]) => list.filter((component) => component.state === state).map(({ id }) => components[id].label);
const listed = new Intl.ListFormat("en-GB", { type: "conjunction" });

/** One sentence on the whole platform, with the incident to look at first. */
function Verdict({ health, openIncident }: { health: Health; openIncident: (id: string) => void }) {
  const [down, degraded, unknown] = (["DOWN", "DEGRADED", "UNKNOWN"] as const).map((state) => named(health.components, state)) as [string[], string[], string[]];
  const [incident] = health.openIncidents;
  const text = {
    OPERATIONAL: "All components work.",
    DEGRADED: `${listed.format(degraded)} ${degraded.length === 1 ? "works" : "work"} only in part.`,
    DOWN: `${listed.format(down)} ${down.length === 1 ? "is" : "are"} down.`,
    UNKNOWN: unknown.length === health.components.length ? "Nothing is measured right now." : `Everything that is measured works. Not measured: ${listed.format(unknown)}.`,
  }[health.status];
  const tone = ({ OPERATIONAL: "success", DEGRADED: "warning", DOWN: "danger", UNKNOWN: "neutral" } as const)[health.status];
  return (
    <Callout
      tone={tone}
      {...(health.status === "UNKNOWN" && { icon: CircleHelp })}
      action={
        incident && (
          <Button small onClick={() => openIncident(incident.id)}>
            View incident
          </Button>
        )
      }
    >
      <strong>{text}</strong> <span className="secondary">{health.openIncidents.length ? `${plural(health.openIncidents.length, "open incident")}: ${incident?.title}.` : "No open incidents."}</span>
    </Callout>
  );
}

function Figures({ metrics }: { metrics: Health["metrics"] | undefined }) {
  const shown = (value: number | null | undefined, format: (value: number) => string) => (value === undefined ? undefined : value === null ? null : format(value));
  return (
    <Metrics
      label="Key figures"
      items={[
        { label: "API availability", value: shown(metrics?.availability, percent), hint: "Last 90 days" },
        { label: "Latency p95", value: shown(metrics?.latencyP95, milliseconds), hint: metrics ? (metrics.latencyP50 === null ? "No requests" : `p50 ${milliseconds(metrics.latencyP50)}`) : undefined },
        { label: "Error rate", value: shown(metrics?.errorRate, percent), hint: metrics && plural(metrics.requests, "request") },
        { label: "Waiting jobs", value: metrics?.waitingJobs, hint: metrics ? (metrics.deadJobs === null ? "Queues not reachable" : `${number(metrics.deadJobs)} dead`) : undefined, href: "/jobs" },
        { label: "Webhook success", value: shown(metrics?.deliverySuccess, percent), hint: metrics && plural(metrics.deliveries, "delivery", "deliveries"), href: "/webhooks" },
        { label: "Email jobs done", value: shown(metrics?.emailSuccess, percent), hint: metrics ? (metrics.emails === null ? "Queues not reachable" : `Of ${number(metrics.emails)} kept in the queues`) : undefined },
      ]}
    />
  );
}

const timesOf = (health: Health) => health.series.map(({ at }) => ({ short: health.range === "24h" ? clock(at) : shortDay(at), long: dateTime(at) }));
const inWords = { "24h": "last 24 hours", "7d": "last 7 days", "30d": "last 30 days" };

function Latency({ health }: { health: Health | undefined }) {
  return (
    <ChartPanel
      title="API latency"
      description="How long answers took. p95: 95 of 100 were faster."
      health={health}
      series={(points) => [
        { label: "p50", values: points.map(({ p50 }) => p50) },
        { label: "p95", values: points.map(({ p95 }) => p95) },
      ]}
      format={(value) => `${number(value)} ms`}
      atLeast={100}
    />
  );
}
function ErrorRate({ health }: { health: Health | undefined }) {
  return (
    <ChartPanel title="Error rate" description="Share of requests answered with a server error." health={health} series={(points) => [{ label: "Error rate", values: points.map(({ errorRate }) => errorRate) }]} format={percent} atLeast={1} />
  );
}

function ChartPanel({ title, description, health, series: read, format, atLeast }: { title: string; description: string; health: Health | undefined; series: (points: Health["series"]) => Series[]; format: (value: number) => string; atLeast: number }) {
  const [table, setTable] = useState(false);
  const series = health && read(health.series);
  const empty = series?.every(({ values }) => values.every((value) => value === null));
  const times = health ? timesOf(health) : [];
  return (
    <Panel
      title={title}
      description={description}
      {...(series &&
        !empty && {
          actions: (
            <Button small variant="ghost" icon={table ? ChartLine : Table2} onClick={() => setTable(!table)}>
              {table ? "Show chart" : "Show table"}
            </Button>
          ),
        })}
    >
      {!series || !health ? (
        <Loading>
          <Skeleton height={240} />
        </Loading>
      ) : empty ? (
        <State icon={ChartLine} title="No requests measured">
          The chart fills as the CRM is used.
        </State>
      ) : (
        <div className="stack-sm">
          {series.length > 1 && !table && (
            <div className="legend">
              {series.map(({ label }, index) => (
                <span key={label}>
                  <i data-line="" data-c={index + 1} />
                  {label}
                </span>
              ))}
            </div>
          )}
          {table ? (
            // biome-ignore lint/a11y/noNoninteractiveTabindex: the table scrolls, and the keyboard must be able to.
            <section className="chart-table" tabIndex={0} aria-label={`${title}, ${inWords[health.range]}`}>
              <table className="table">
                <thead>
                  <tr>
                    <th scope="col">From (UTC)</th>
                    {series.map(({ label }) => (
                      <th key={label} scope="col" className="col-num">
                        {label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {times.map(({ long }, index) => (
                    <tr key={long}>
                      <td>{long.replace(" UTC", "")}</td>
                      {series.map(({ label, values }) => {
                        const value = values[index] ?? null;
                        return (
                          <td key={label} className="col-num">
                            {value === null ? <span className="muted">—</span> : format(value)}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          ) : (
            <LineChart label={`${title}, ${inWords[health.range]}`} series={series} times={times} format={format} atLeast={atLeast} />
          )}
        </div>
      )}
    </Panel>
  );
}

function Components({ list }: { list: readonly Component[] | undefined }) {
  return (
    <Panel title="Components" description="One bar per day, last 90 days. Grey: not measured." flush>
      {!list ? (
        <div className="panel-body">
          <Loading>
            {[88, 94, 90, 96, 86, 92, 95].map((width) => (
              <Skeleton key={width} width={`${width}%`} height={24} />
            ))}
          </Loading>
        </div>
      ) : (
        <ul className="components">
          {list.map((component) => {
            const { label, icon } = components[component.id];
            const { label: state, tone, icon: stateIcon } = states[component.state];
            return (
              <li key={component.id}>
                <span className="component-name">
                  <Icon of={icon} className="muted" />
                  <span>
                    <span className="medium">{label}</span>
                    <br />
                    <span className="xsmall muted">{detailOf(component)}</span>
                  </span>
                </span>
                <Uptime name={label} days={component.days} />
                <span className="num small nowrap">{component.availability === null ? <span className="muted">—</span> : percent(component.availability)}</span>
                <span>
                  <Badge tone={tone} icon={stateIcon}>
                    {state}
                  </Badge>
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}
function detailOf({ state, errorCode, checkedAt, durationMs }: Component): string {
  if (state === "UNKNOWN") return checkedAt ? `Last measured ${relative(checkedAt)}` : "Never measured";
  if (errorCode) return reasonText(errorCode);
  return durationMs === null ? "Works" : `Answers in ${milliseconds(durationMs)}`;
}
/** Bars for the eye, one sentence for a screen reader. */
function Uptime({ name, days }: { name: string; days: Component["days"] }) {
  const [measured, bad] = [days.filter(({ state }) => state !== null).length, days.filter(({ state }) => state === "DOWN" || state === "DEGRADED").length];
  return (
    <span className="uptime" role="img" aria-label={`${name}: ${measured ? `${plural(measured, "day")} measured in the last 90, ${bad} with problems` : "not measured in the last 90 days"}`}>
      {days.map(({ day, state, availability }) => (
        <i key={day} data-state={state ?? "NONE"} title={`${date(day)}: ${state === null ? "not measured" : `${states[state].label.toLowerCase()}${availability === null ? "" : `, ${percent(availability)} available`}`}`} />
      ))}
    </span>
  );
}

const lasted = ({ startedAt, resolvedAt }: Incident) => (resolvedAt ? duration(startedAt, resolvedAt) : `${duration(startedAt)} so far`);
const IncidentBadge = ({ status }: { status: Incident["status"] }) => (
  <Badge tone={incidentStates[status].tone} icon={incidentStates[status].icon}>
    {incidentStates[status].label}
  </Badge>
);

function Incidents({ openIncident }: { openIncident: (id: string) => void }) {
  const [limit, setLimit] = useState(10);
  const query = useQuery({
    queryKey: ["incidents", limit],
    queryFn: ({ signal }) => api<Schema["OperatorIncidentListResponse"]>("GET", `incidents?limit=${limit}`, { signal }),
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  });
  const answer = query.data;
  return (
    <Panel
      title="Incidents"
      description="Opened after two failed checks in a row, closed after two good ones."
      flush
      {...(answer &&
        answer.data.length < answer.total &&
        limit < 100 && {
          footer: (
            <Button small onClick={() => setLimit(100)} pending={query.isPlaceholderData} pendingLabel="Loading…">
              Show more
            </Button>
          ),
        })}
    >
      {query.isError && answer && (
        <div className="panel-body">
          <RefreshFailure what="The incidents" error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />
        </div>
      )}
      {!answer && query.isError ? (
        <ErrorState error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />
      ) : !answer ? (
        <div className="panel-body">
          <Loading>
            <Skeleton width="60%" />
            <Skeleton width="45%" />
          </Loading>
        </div>
      ) : answer.data.length === 0 ? (
        <State icon={CircleCheck} title="No incidents">
          One opens by itself when a component stays down.
        </State>
      ) : (
        <ul className="list">
          {answer.data.map((incident) => (
            <li key={incident.id}>
              <button type="button" className="row-button" onClick={() => openIncident(incident.id)}>
                <span className="grow">
                  <span className="medium">{incident.title}</span>
                  <br />
                  <span className="xsmall muted">
                    {dateTime(incident.startedAt)} · {lasted(incident)}
                  </span>
                </span>
                <IncidentBadge status={incident.status} />
                <Icon of={ChevronRight} className="muted" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function IncidentDetails({ id, back }: { id: string; back: string }) {
  const query = useQuery({ queryKey: ["incidents", "one", id], queryFn: ({ signal }) => api<Schema["OperatorIncidentResponse"]>("GET", `incidents/${encodeURIComponent(id)}`, { signal }) });
  if (query.isError && !query.data) {
    const missing = query.error instanceof ApiFailure && (query.error.status === 404 || query.error.status === 400);
    return missing ? <NotFoundState what="Incident" back={back} backLabel="Back to System Health" /> : <ErrorState error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />;
  }
  if (!query.data) {
    return (
      <Loading>
        <Skeleton width="60%" height={18} />
        <Skeleton width="80%" />
        <Skeleton width="70%" />
      </Loading>
    );
  }
  const incident = query.data.data;
  return (
    <>
      <div className="stack-sm">
        <h3>{incident.title}</h3>
        <div className="row-wrap">
          <IncidentBadge status={incident.status} />
          <Badge tone="plain" icon={components[incident.component].icon}>
            {components[incident.component].label}
          </Badge>
        </div>
      </div>
      <KeyValues
        pairs={[
          ["Started", dateTime(incident.startedAt)],
          ["Resolved", incident.resolvedAt ? dateTime(incident.resolvedAt) : "Not yet"],
          ["Lasted", lasted(incident)],
        ]}
      />
      <section aria-label="Updates">
        <div className="section-title">Updates</div>
        <Timeline
          items={[...incident.updates]
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
            .map(({ status, message, createdAt }) => ({ key: `${createdAt}${status}`, icon: incidentStates[status].icon, tone: incidentStates[status].tone, title: message, meta: `${dateTime(createdAt)} · ${incidentStates[status].label}` }))}
        />
      </section>
    </>
  );
}
