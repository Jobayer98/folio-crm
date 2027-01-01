"use client";
import { type UseQueryResult, useQuery } from "@tanstack/react-query";
import { Ban, CirclePlay, History, Lock, Plug, Repeat, Trash2, User, Users } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { type ReactNode, useMemo } from "react";
import { BusinessStatusBadge, SubscriptionBadge } from "../../components/business-status";
import { ConnectionBadge, scopeName } from "../../components/connection-status";
import { usageLabels, usageText } from "../../components/plan-usage";
import { DataTable, type TableConfig, specOf } from "../../components/table/data-table";
import { Avatar, Badge, Button, Callout, ErrorState, Icon, KeyValues, LinkTabs, Loading, NotFoundState, PageHeader, Panel, Person, RefreshFailure, Skeleton, State, Timeline, UsageBar } from "../../components/ui";
import { UserStatusBadge } from "../../components/user-status";
import { type Schema, api, isMissing } from "../../lib/api";
import { actionLabel, date, dateTime, money, number, relative, sentence } from "../../lib/format";
import { type Entry, entryResults, entrySpec, entryTable } from "../audit/public";
import { BusinessInvoices } from "../billing/public";
import { discountText } from "../coupons/public";
import { Page, PageSkeleton, useSession } from "../shell/public";
import { ManageSubscription } from "../subscriptions/public";
import { BusinessAccess } from "../support/public";
import { useBusinessActions } from "./actions";
import { type BusinessDetail, type Usage, categories, roles } from "./data";
import { type BusinessTab, businessTabs } from "./tabs";

type Member = Schema["OperatorBusinessMember"];
type Connection = Schema["OperatorBusinessConnection"];

const hrefOf = (id: string, tab: BusinessTab) => `/businesses/${id}${tab === "overview" ? "" : `/${tab}`}`;
const none = <span className="muted">—</span>;

/** One business: what it pays for, who is in it and what happened to it. Never what is in its records. */
export function BusinessPage({ tab }: { tab: BusinessTab }) {
  const { businessId } = useParams<{ businessId: string }>();
  const { can } = useSession();
  const query = useQuery({
    queryKey: ["business", businessId],
    queryFn: ({ signal }) => api<Schema["OperatorBusinessResponse"]>("GET", `businesses/${encodeURIComponent(businessId)}`, { signal }),
    enabled: can("businesses.view"),
  });
  const business = query.data?.data;
  const title = business ? (tab === "overview" ? business.name : `${businessTabs[tab]} · ${business.name}`) : "Business";
  return (
    <Page title={title} permission="businesses.view" parent={{ label: "Businesses", href: "/businesses" }}>
      {business ? (
        <>
          {query.isError && <RefreshFailure what="This business" error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />}
          <Frame business={business} tab={tab} />
        </>
      ) : query.isError ? (
        <div className="panel">
          {isMissing(query.error) ? <NotFoundState what="Business" back="/businesses" backLabel="Back to businesses" /> : <ErrorState error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />}
        </div>
      ) : (
        <PageSkeleton />
      )}
    </Page>
  );
}

function Frame({ business, tab }: { business: BusinessDetail; tab: BusinessTab }) {
  const { entries, askForAccess, dialog } = useBusinessActions();
  const { id, name, owner, planName, subscription, suspension, erasureDueAt } = business;
  const [action] = entries(business);
  const access = askForAccess({ business });
  const content: Record<BusinessTab, ReactNode> = {
    overview: <Overview business={business} />,
    workspaces: <Workspaces id={id} />,
    members: <Members id={id} name={name} />,
    subscription: <Subscription business={business} />,
    usage: <UsageTab id={id} />,
    integrations: <Connections id={id} name={name} />,
    activity: <Activity id={id} name={name} />,
  };
  return (
    <>
      <PageHeader
        title={name}
        leading={<Avatar square size="lg" name={name} />}
        badges={<BusinessStatusBadge status={business.status} />}
        meta={
          <>
            <span>
              <Icon of={Repeat} />
              {planName ?? "No plan"} {subscription && <SubscriptionBadge state={subscription} />}
            </span>
            <span>
              <Icon of={User} />
              {owner?.name ?? "No active Owner"}
            </span>
            <span className="mono">{id}</span>
          </>
        }
        actions={
          <>
            {access && (
              <Button {...(access.icon && { icon: access.icon })} onClick={access.onSelect}>
                {access.label}
              </Button>
            )}
            {action && !suspension && (
              <Button {...(action.icon && { icon: action.icon })} variant="danger-soft" onClick={action.onSelect}>
                {action.label}
              </Button>
            )}
          </>
        }
      />
      {suspension && (
        <Callout
          tone="danger"
          icon={Ban}
          action={
            action && (
              <Button small icon={CirclePlay} onClick={action.onSelect}>
                Reactivate
              </Button>
            )
          }
        >
          <strong>
            Suspended {dateTime(suspension.suspendedAt)}: {categories[suspension.category]}.
          </strong>{" "}
          {suspension.note} <span className="muted">By {suspension.by ?? "a former administrator"}.</span>
        </Callout>
      )}
      {erasureDueAt && (
        <Callout tone="warning" icon={Trash2}>
          <strong>Its Owner asked to erase it.</strong> Everything is deleted from {date(erasureDueAt)} on. Until then its Owner can cancel.
        </Callout>
      )}
      <LinkTabs
        label="Business sections"
        current={hrefOf(id, tab)}
        tabs={(Object.keys(businessTabs) as BusinessTab[]).map((key) => ({ href: hrefOf(id, key), label: businessTabs[key], ...(key === "members" && { count: business.members }) }))}
      />
      {content[tab]}
      {dialog}
    </>
  );
}

/** A panel's own request: its shape while it loads, and a way to try again. */
function Loaded<T>({ query, children }: { query: UseQueryResult<T>; children: (data: T) => ReactNode }) {
  if (query.data === undefined) {
    return query.isError ? (
      <ErrorState error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />
    ) : (
      <Loading>
        {[72, 54, 63, 48].map((width) => (
          <Skeleton key={width} width={`${width}%`} height={14} />
        ))}
      </Loading>
    );
  }
  return (
    <>
      {query.isError && <RefreshFailure what="This part" error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />}
      {children(query.data)}
    </>
  );
}
const usePart = <T,>(id: string, part: string) => useQuery({ queryKey: ["business", id, part], queryFn: ({ signal }) => api<T>("GET", `businesses/${id}/${part}`, { signal }) });

/** The total leaves out a coupon that is for the first invoice only. */
const billingPairs = (billing: NonNullable<BusinessDetail["billing"]>): Array<readonly [string, ReactNode]> => {
  const { state, interval, priceMinor, currency, seats, trialEndsAt, periodEndsAt, graceEndsAt, addons, recurringMinor } = billing;
  const period = interval === "YEAR" ? "year" : "month";
  return [
    ["Plan", `${billing.planName}, version ${billing.planVersion}`],
    ["Price", `${money(priceMinor, currency)} per seat a ${period}`],
    ["Seats", number(seats)],
    ...(addons.length > 0 ? ([["Add-ons", addons.map(({ name, quantity }) => (quantity === 1 ? name : `${number(quantity)} × ${name}`)).join(", ")]] as const) : []),
    ...(state === "TRIALING" ? [] : ([[`Total a ${period}`, money(recurringMinor, currency)]] as const)),
    ...(state === "TRIALING" && trialEndsAt ? ([["Trial ends", dateTime(trialEndsAt)]] as const) : []),
    ...(state === "PAST_DUE" && graceEndsAt ? ([["Read-only from", dateTime(graceEndsAt)]] as const) : []),
    ...(periodEndsAt && state !== "TRIALING" && state !== "PAUSED" ? ([[state === "CANCELING" ? "Ends" : "Paid until", date(periodEndsAt)]] as const) : []),
  ];
};

function Overview({ business }: { business: BusinessDetail }) {
  const { id, owner, billing, registeredAt, lastActivityAt } = business;
  const usage = usePart<Schema["OperatorBusinessUsageResponse"]>(id, "usage");
  const history = usePart<Schema["OperatorBusinessEntryListResponse"]>(id, "activity?limit=8");
  return (
    <div className="grid cols-main align-start">
      <div className="stack">
        <Panel title="Business information">
          <KeyValues
            pairs={[
              ["Owner", owner && <Contact key="owner" {...owner} />],
              ["Members", number(business.members)],
              ["Registered", dateTime(registeredAt)],
              ["Last activity", lastActivityAt ? relative(lastActivityAt) : "None counted yet"],
              ["Business ID", <span key="id" className="mono">{id}</span>],
            ]}
          />
        </Panel>
        <Panel title="Account history">
          <Loaded query={history}>
            {({ data }) =>
              data.length ? (
                <Timeline items={data.map(entryItem)} />
              ) : (
                <State icon={History} title="Nothing yet">
                  What administrators do to this business appears here.
                </State>
              )
            }
          </Loaded>
        </Panel>
      </div>
      <div className="stack">
        <Panel title="Subscription" actions={billing && <SubscriptionBadge state={billing.state} />} {...(billing && { footer: <Link className="small" href={hrefOf(id, "subscription")}>Subscription details</Link> })}>
          {billing ? <KeyValues pairs={billingPairs(billing)} /> : <State icon={Repeat} title="No subscription" />}
        </Panel>
        <Panel title="Usage" footer={<Link className="small" href={hrefOf(id, "usage")}>All limits</Link>}>
          <Loaded query={usage}>{({ data }) => <UsageList items={data.items.slice(0, 4)} />}</Loaded>
        </Panel>
      </div>
    </div>
  );
}
function Contact({ id, name, email }: { id: string; name: string; email: string }) {
  const { can } = useSession();
  return (
    <>
      {can("users.view") ? <Link href={`/users/${id}`}>{name}</Link> : name} <span className="muted">{email}</span>
    </>
  );
}

function entryItem({ id, action, result, operatorName, occurredAt, reason }: Entry) {
  const mark = action === "business.suspend" && result === "SUCCESS" ? { tone: "danger" as const, icon: Ban } : entryResults[result];
  return {
    key: id,
    ...mark,
    title: `${actionLabel(action)}${result === "SUCCESS" ? "" : ` (${entryResults[result].label.toLowerCase()})`}`,
    meta: `${dateTime(occurredAt)} · ${operatorName}${reason ? ` · ${reason}` : ""}`,
  };
}

const RecordsStayInside = () => (
  <Callout tone="neutral" icon={Lock}>
    Administrators see how many records there are, never what is in them.
  </Callout>
);

function Workspaces({ id }: { id: string }) {
  const query = usePart<Schema["OperatorBusinessWorkspaceListResponse"]>(id, "workspaces");
  const count = (value: number | null) => (value === null ? none : number(value));
  return (
    <>
      <RecordsStayInside />
      <Panel flush={query.data !== undefined}>
        <Loaded query={query}>
          {({ data }) => (
            // biome-ignore lint/a11y/noNoninteractiveTabindex: a wide table scrolls sideways, and the keyboard must be able to.
            <section className="table-wrap" tabIndex={0} aria-label="Workspaces">
              <table className="table stack-table">
                <caption className="sr-only">Workspaces</caption>
                <thead>
                  <tr>
                    <th scope="col">Workspace</th>
                    <th scope="col">Status</th>
                    {["Members", "Contacts", "Companies", "Leads", "Deals"].map((name) => (
                      <th key={name} scope="col" className="col-num">
                        {name}
                      </th>
                    ))}
                    <th scope="col">Counted</th>
                    <th scope="col">Created</th>
                  </tr>
                </thead>
                <tbody>
                  {data.map((space) => (
                    <tr key={space.id}>
                      <td className="cell-primary" data-label="Workspace">
                        {space.id === id ? (
                          <Person square name={space.name} detail="This business" />
                        ) : (
                          <Link href={`/businesses/${space.id}`}>
                            <Person square name={space.name} detail="Another business of its Owner" />
                          </Link>
                        )}
                      </td>
                      <td data-label="Status">
                        <BusinessStatusBadge status={space.status} />
                      </td>
                      <td className="col-num" data-label="Members">{number(space.members)}</td>
                      <td className="col-num" data-label="Contacts">{count(space.contacts)}</td>
                      <td className="col-num" data-label="Companies">{count(space.companies)}</td>
                      <td className="col-num" data-label="Leads">{count(space.leads)}</td>
                      <td className="col-num" data-label="Deals">{count(space.deals)}</td>
                      <td data-label="Counted" className="nowrap">{space.countedDay ? date(space.countedDay) : "Not yet"}</td>
                      <td data-label="Created" className="nowrap">{date(space.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}
        </Loaded>
      </Panel>
    </>
  );
}

const memberColumns: TableConfig<Member>["columns"] = [
  { key: "name", label: "Member", sort: "name", render: ({ name, email }) => <Person name={name} detail={email} /> },
  { key: "role", label: "CRM role", sort: "role", render: ({ role }) => <Badge tone="plain">{roles[role]}</Badge> },
  { key: "status", label: "Membership", render: ({ status }) => (status === "ACTIVE" ? <Badge tone="success">Active</Badge> : <Badge>Deactivated</Badge>) },
  { key: "user", label: "User", render: ({ userStatus }) => <UserStatusBadge status={userStatus} /> },
  { key: "active", label: "Last active", render: ({ lastActiveAt }) => <span className="nowrap">{lastActiveAt ? relative(lastActiveAt) : "Never"}</span> },
  { key: "joined", label: "Joined", sort: "joined", render: ({ joinedAt }) => <span className="nowrap">{date(joinedAt)}</span> },
];
const memberBase = { defaultSort: "role", defaultSize: 25, columns: memberColumns, label: "Members", path: "", rowKey: ({ id }: Member) => id, rowName: ({ name }: Member) => name, search: "Search name or email", empty: { icon: Users, title: "No members", text: "Nobody belongs to this business." } } satisfies TableConfig<Member>;
const memberSpec = specOf<Member>(memberBase, ["role", "status"]);
function Members({ id, name }: { id: string; name: string }) {
  const { can } = useSession();
  const linked = can("users.view");
  const config = useMemo<TableConfig<Member>>(
    () => ({ ...memberBase, label: `Members of ${name}`, path: `businesses/${id}/members`, ...(linked && { rowHref: ({ userId }: Member) => `/users/${userId}` }) }),
    [id, name, linked],
  );
  return (
    <DataTable
      config={config}
      spec={memberSpec}
      filters={[
        { name: "role", label: "CRM role", options: Object.entries(roles).map(([value, label]) => ({ value, label })) },
        { name: "status", label: "Membership", options: [{ value: "ACTIVE", label: "Active" }, { value: "DEACTIVATED", label: "Deactivated" }] },
      ]}
    />
  );
}

function Subscription({ business }: { business: BusinessDetail }) {
  const { can } = useSession();
  return (
    <div className="stack-lg">
      <Terms business={business} />
      {can("billing.view") && <BusinessInvoices businessId={business.id} name={business.name} />}
    </div>
  );
}
function Terms({ business: { id, billing, suspension } }: { business: BusinessDetail }) {
  return (
    <Panel
      title="Subscription"
      actions={
        billing && (
          <>
            <SubscriptionBadge state={billing.state} />
            <ManageSubscription businessId={id} />
          </>
        )
      }
    >
      {billing ? (
        <div className="stack">
          {suspension && <Callout tone="neutral">The suspension did not change the subscription. It goes on until its Owner cancels it.</Callout>}
          <KeyValues pairs={[...billingPairs(billing), ...(billing.coupon ? ([["Coupon", <CouponUse key="coupon" coupon={billing.coupon} />]] as const) : [])]} />
        </div>
      ) : (
        <State icon={Repeat} title="No subscription">
          This business has never had a plan or a trial.
        </State>
      )}
    </Panel>
  );
}

function CouponUse({ coupon }: { coupon: NonNullable<NonNullable<BusinessDetail["billing"]>["coupon"]> }) {
  const { can } = useSession();
  const { id, code, redeemedAt, running, endsAt } = coupon;
  return (
    <>
      {can("coupons.view") ? <Link className="mono" href={`/coupons/${id}`}>{code}</Link> : <span className="mono">{code}</span>} {discountText(coupon)}
      <span className="xsmall muted block">
        Used on {date(redeemedAt)}. {running ? (endsAt ? `The discount runs until ${date(endsAt)}.` : "The discount runs on.") : "The discount is over."}
      </span>
    </>
  );
}

function UsageTab({ id }: { id: string }) {
  const query = usePart<Schema["OperatorBusinessUsageResponse"]>(id, "usage");
  const data = query.data?.data;
  const counted = data && (data.countedDay ? `Storage, rules and API keys as counted on ${date(data.countedDay)}` : "Storage, rules and API keys are counted once a day; not yet for this business");
  return (
    <Panel title="Usage against limits" {...(counted && { description: `${data.planName ? `Limits of ${data.planName}` : "No plan limits it"}. ${counted}.` })}>
      <Loaded query={query}>{({ data }) => <UsageList items={data.items} />}</Loaded>
    </Panel>
  );
}
const UsageList = ({ items }: { items: readonly Usage[] }) => (
  <div className="stack">
    {items.flatMap(({ key, used, limit }) => {
      const label = usageLabels[key];
      // Limits on speed and age have nothing that is used up.
      const rate = key === "automation_runs_hour" || key === "automation_history_days";
      if (!label || (rate && limit === null)) return [];
      return [<UsageBar key={key} label={label} used={used} limit={limit} format={(value) => usageText(key, value)} rate={rate} />];
    })}
  </div>
);

const providers: Record<string, string> = { gmail: "Gmail", microsoft: "Microsoft 365" };
const connectionBase = {
  label: "Connections", path: "", defaultSort: "", defaultSize: 25, rowKey: ({ id }: Connection) => id, rowName: ({ provider }: Connection) => providers[provider] ?? sentence(provider),
  empty: { icon: Plug, title: "No connections", text: "This business has not connected anything." },
  columns: [
    { key: "provider", label: "Provider", render: ({ provider, scope }) => <Person square name={providers[provider] ?? sentence(provider)} detail={scopeName(scope)} /> },
    { key: "by", label: "Connected by", render: ({ connectedBy }) => connectedBy.name },
    { key: "status", label: "Status", render: ({ status }) => <ConnectionBadge status={status} /> },
    { key: "success", label: "Last worked", render: ({ lastSuccessAt }) => (lastSuccessAt ? <span className="nowrap">{relative(lastSuccessAt)}</span> : "Never") },
    { key: "error", label: "Last error", render: ({ lastErrorAt, lastErrorCode }) => (lastErrorAt ? <span title={dateTime(lastErrorAt)}><span className="mono">{lastErrorCode ?? "Unknown"}</span> · {relative(lastErrorAt)}</span> : none) },
    { key: "created", label: "Connected", render: ({ createdAt }) => <span className="nowrap">{date(createdAt)}</span> },
  ],
} satisfies TableConfig<Connection>;
const connectionSpec = specOf<Connection>(connectionBase, []);
function Connections({ id, name }: { id: string; name: string }) {
  const config = useMemo(() => ({ ...connectionBase, label: `Connections of ${name}`, path: `businesses/${id}/connections` }), [id, name]);
  return (
    <>
      <Callout tone="neutral" icon={Plug}>
        What this business connected in its own workspace. Its credentials and the names of its outside accounts are not shown.
      </Callout>
      <DataTable config={config} spec={connectionSpec} filters={[]} />
    </>
  );
}

function Activity({ id, name }: { id: string; name: string }) {
  const { can } = useSession();
  const config = useMemo(() => entryTable(`What administrators did to ${name}`, `businesses/${id}/activity`, "What administrators do to this business appears here."), [id, name]);
  return (
    <>
      <Callout tone="neutral" icon={Lock} action={can("audit.view") && <Link className="small" href={`/audit?businessId=${id}`}>Open in audit log</Link>}>
        What administrators did to this business. What its members do stays in their own audit log.
      </Callout>
      <DataTable config={config} spec={entrySpec} filters={[]} />
      {can("support.view") && <BusinessAccess businessId={id} name={name} />}
    </>
  );
}
