"use client";
import { Archive, History, Pencil, Repeat, Rocket, Users } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { type ReactNode, useMemo, useState } from "react";
import { SubscriptionBadge } from "../../components/business-status";
import { Drawer } from "../../components/overlays";
import { DataTable, type TableConfig, specOf } from "../../components/table/data-table";
import { Badge, Button, Callout, ErrorState, Icon, KeyValues, LinkButton, LinkTabs, Loading, NotFoundState, PageHeader, Panel, RefreshFailure, Skeleton } from "../../components/ui";
import { type Schema, isMissing } from "../../lib/api";
import { dateTime, number, plural } from "../../lib/format";
import { Page, PageSkeleton, useSession } from "../shell/public";
import { editLabel, usePlanActions } from "./actions";
import { type Catalogue, ChangeList, type PlanDetail, PlanBadge, type PlanVersion, VersionBadge, addonGain, addonPrices, limitText, priceText, trialText, useCatalogue, usePlan, useVersions } from "./data";
import { type PlanTab, planTabs } from "./tabs";

type Entry = Schema["OperatorPlanHistoryEntry"];
type Subscriber = Schema["OperatorPlanSubscriber"];
const hrefOf = (code: string, tab: PlanTab) => `/plans/${code}${tab === "overview" ? "" : `/${tab}`}`;

/** One plan: what it includes, its versions and who has it. */
export function PlanPage({ tab }: { tab: PlanTab }) {
  const { planCode } = useParams<{ planCode: string }>();
  const { can } = useSession();
  const allowed = can("plans.view");
  const query = usePlan(planCode, allowed);
  const catalogue = useCatalogue(allowed);
  const plan = query.data;
  const failed = [query, catalogue].find(({ isError }) => isError);
  const retry = () => Promise.all([query.refetch(), catalogue.refetch()]);
  const retrying = query.isFetching || catalogue.isFetching;
  const title = plan ? (tab === "overview" ? plan.name : `${planTabs[tab]} · ${plan.name}`) : "Plan";
  return (
    <Page title={title} permission="plans.view" parent={{ label: "Plans & Packages", href: "/plans" }}>
      {plan && catalogue.data ? (
        <>
          {failed && <RefreshFailure what="This plan" error={failed.error} onRetry={retry} retrying={retrying} />}
          <Frame plan={plan} catalogue={catalogue.data} tab={tab} />
        </>
      ) : failed ? (
        <div className="panel">{query.isError && isMissing(query.error) ? <NotFoundState what="Plan" back="/plans" backLabel="Back to plans" /> : <ErrorState error={failed.error} onRetry={retry} retrying={retrying} />}</div>
      ) : (
        <PageSkeleton />
      )}
    </Page>
  );
}

function Frame({ plan, catalogue, tab }: { plan: PlanDetail; catalogue: Catalogue; tab: PlanTab }) {
  const { can } = useSession();
  const router = useRouter();
  const { allowed, open, dialog } = usePlanActions({ onGone: () => router.push("/plans") });
  const { code, name, status, draft, published } = plan;
  const shown = published ?? draft?.contents;
  const editable = can("plans.manage") && status !== "ARCHIVED";
  const content: Record<PlanTab, ReactNode> = {
    overview: shown ? <Overview plan={plan} shown={shown} catalogue={catalogue} /> : null,
    versions: <Versions plan={plan} catalogue={catalogue} />,
    subscribers: <Subscribers plan={plan} />,
  };
  return (
    <>
      <PageHeader
        title={name}
        {...(shown && { description: shown.description })}
        badges={
          <>
            <PlanBadge status={status} />
            {plan.isDefault && <Badge tone="plain">Default</Badge>}
            {plan.sample && <Badge tone="plain">Sample</Badge>}
          </>
        }
        meta={
          <>
            <span>
              <Icon of={History} />
              Version {plan.number}
            </span>
            <span>
              <Icon of={Users} />
              {plural(plan.subscribers, "subscriber")}
            </span>
            <span className="mono">{code}</span>
          </>
        }
        actions={
          <>
            {allowed("archive", plan) && (
              <Button icon={Archive} variant="danger-soft" onClick={() => open("archive", plan)}>
                Archive
              </Button>
            )}
            {editable && (
              <LinkButton icon={Pencil} href={`/plans/${code}/edit`}>
                {editLabel(plan)}
              </LinkButton>
            )}
            {allowed("publish", plan) && (
              <Button icon={Rocket} variant="primary" onClick={() => open("publish", plan)}>
                Publish v{plan.draftNumber}
              </Button>
            )}
          </>
        }
      />
      {status === "ARCHIVED" && (
        <Callout tone="neutral" icon={Archive}>
          <strong>This plan is archived.</strong> Nobody can choose it any more, and it can't change. Those who have it keep it.
        </Callout>
      )}
      {draft && (
        <Callout
          tone={draft.issues.errors.length > 0 ? "warning" : "info"}
          icon={Pencil}
          action={
            allowed("discard", plan) && (
              <Button small onClick={() => open("discard", plan)}>
                {published ? "Discard draft" : "Delete plan"}
              </Button>
            )
          }
        >
          <strong>{published ? `Draft v${draft.contents.number}: ${draft.changes.length === 0 ? "no changes yet" : plural(draft.changes.length, "change")}.` : "This plan was never published."}</strong>{" "}
          {draft.issues.errors.length > 0 ? `${plural(draft.issues.errors.length, "error")} to fix before it can be published.` : "Customers see nothing of it until it is published."}
        </Callout>
      )}
      <LinkTabs label="Plan sections" current={hrefOf(code, tab)} tabs={(Object.keys(planTabs) as PlanTab[]).map((key) => ({ href: hrefOf(code, key), label: planTabs[key], ...(key === "subscribers" && { count: plan.subscribers }) }))} />
      {content[tab]}
      {dialog}
    </>
  );
}

function Overview({ plan, shown, catalogue }: { plan: PlanDetail; shown: PlanVersion; catalogue: Catalogue }) {
  const { currency, draft, published } = plan;
  const included = catalogue.modules.filter(({ key }) => shown.modules.includes(key));
  const others = catalogue.modules.filter(({ key }) => !shown.modules.includes(key));
  const { can } = useSession();
  return (
    <div className="grid cols-main align-start">
      <div className="stack">
        <Panel title="Modules" description={`${number(included.length)} of ${number(catalogue.modules.length)} included`}>
          <div className="stack">
            {included.length > 0 ? (
              <ul className="module-grid">
                {included.map(({ key, name, description }) => (
                  <li key={key}>
                    <span className="small medium">{can("features.view") ? <Link href={`/modules/${key}`}>{name}</Link> : name}</span>
                    <span className="xsmall muted block">{description}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="small muted">No module yet.</p>
            )}
            {others.length > 0 && <p className="small muted">Not included: {others.map(({ name }) => name).join(", ")}.</p>}
          </div>
        </Panel>
        <Panel title="Features and limits">
          <KeyValues pairs={catalogue.entitlements.map(({ key, name, kind }) => [kind === "QUOTA" ? `${name} a month` : name, limitText(key, shown.entitlements[key] ?? 0)] as const)} />
        </Panel>
        <Panel title="Add-ons" description="Sold on top of the plan, once for the whole subscription">
          {shown.addons.length > 0 ? (
            <ul className="stack-sm">
              {shown.addons.map((addon) => (
                <li key={addon.name} className="row-wrap between change-line small">
                  <span className="medium">{addon.name}</span>
                  <span className="secondary">
                    {addonGain(addon, catalogue)} · {addonPrices(addon, currency)}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="small muted">None in this version.</p>
          )}
        </Panel>
      </div>
      <div className="stack">
        <Panel title="Pricing" description="Per seat, before tax">
          <KeyValues
            pairs={[
              ["Per month", priceText(shown.monthlyMinor, currency)],
              ["Per year", priceText(shown.yearlyMinor, currency)],
              ["Trial", trialText(shown.trialDays)],
            ]}
          />
        </Panel>
        <Panel title={`Version ${shown.number}`} actions={<VersionBadge state={shown.state} />}>
          <KeyValues
            pairs={[
              ["Note", shown.note || "—"],
              ...(shown.publishedAt ? ([["Published", dateTime(shown.publishedAt)], ["By", shown.publishedBy ?? "First setup"]] as const) : ([["Saved", dateTime(shown.updatedAt)]] as const)),
            ]}
          />
        </Panel>
        {draft && published && draft.changes.length > 0 && (
          <Panel title={`Changes in draft v${draft.contents.number}`}>
            <ChangeList changes={draft.changes} catalogue={catalogue} currency={currency} />
          </Panel>
        )}
      </div>
    </div>
  );
}

function Versions({ plan, catalogue }: { plan: PlanDetail; catalogue: Catalogue }) {
  const query = useVersions(plan.code);
  const [opened, setOpened] = useState<Entry>();
  const { currency, code } = plan;
  if (!query.data) {
    return (
      <Panel>
        {query.isError ? (
          <ErrorState error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />
        ) : (
          <Loading>
            {[72, 54, 63].map((width) => (
              <Skeleton key={width} width={`${width}%`} height={14} />
            ))}
          </Loading>
        )}
      </Panel>
    );
  }
  const { data, total } = query.data;
  return (
    <>
      {query.isError && <RefreshFailure what="The versions" error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />}
      <Panel flush>
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a wide table scrolls sideways, and the keyboard must be able to. */}
        <section className="table-wrap" tabIndex={0} aria-label="Versions">
          <table className="table stack-table">
            <caption className="sr-only">Versions of {plan.name}</caption>
            <thead>
              <tr>
                <th scope="col">Version</th>
                <th scope="col">Status</th>
                <th scope="col" className="col-num">Per month</th>
                <th scope="col" className="col-num">Per year</th>
                <th scope="col" className="col-num">Subscribers</th>
                <th scope="col">Published</th>
                <th scope="col">Note</th>
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {data.map((version) => (
                <tr key={version.number}>
                  <td className="cell-primary medium" data-label="Version">v{version.number}</td>
                  <td data-label="Status">
                    <VersionBadge state={version.state} />
                  </td>
                  <td className="col-num nowrap" data-label="Per month">{priceText(version.monthlyMinor, currency)}</td>
                  <td className="col-num nowrap" data-label="Per year">{priceText(version.yearlyMinor, currency)}</td>
                  <td className="col-num" data-label="Subscribers">
                    {version.subscribers > 0 ? <Link href={`/plans/${code}/subscribers?number=${version.number}`}>{number(version.subscribers)}</Link> : 0}
                  </td>
                  <td data-label="Published">
                    {version.publishedAt ? (
                      <span>
                        <span className="nowrap">{dateTime(version.publishedAt)}</span>
                        <span className="xsmall muted block">{version.publishedBy ?? "First setup"}</span>
                      </span>
                    ) : (
                      <span className="muted">Not yet</span>
                    )}
                  </td>
                  <td data-label="Note" className="version-note">{version.note}</td>
                  <td>
                    <Button small onClick={() => setOpened(version)} aria-label={`Changes in version ${version.number}`}>
                      Changes
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </Panel>
      {total > data.length && <p className="small muted">The latest {number(data.length)} of {number(total)} versions.</p>}
      {opened && (
        <Drawer open onOpenChange={() => setOpened(undefined)} title={`${opened.name} v${opened.number}`} description={opened.note}>
          {opened.changes.length > 0 ? (
            <ChangeList changes={opened.changes} catalogue={catalogue} currency={currency} />
          ) : (
            <p className="small muted">{opened.number === data.at(-1)?.number && total <= data.length ? "This is the first version." : "Nothing changed but the note."}</p>
          )}
        </Drawer>
      )}
    </>
  );
}

const states = [
  { value: "TRIALING", label: "Trial" },
  { value: "ACTIVE", label: "Active" },
  { value: "PAST_DUE", label: "Past due" },
  { value: "CANCELING", label: "Canceled" },
  { value: "PAUSED", label: "Paused" },
];
const subscriberTable = {
  label: "Subscribers",
  path: "",
  defaultSort: "name",
  defaultSize: 25,
  search: "Search businesses",
  rowKey: ({ businessId }: Subscriber) => businessId,
  rowName: ({ name }: Subscriber) => name,
  empty: { icon: Repeat, title: "No subscribers", text: "No business has this plan now." },
  columns: [
    { key: "name", label: "Business", sort: "name", render: ({ name }: Subscriber) => <strong className="medium">{name}</strong> },
    { key: "number", label: "Version", sort: "number", render: ({ number: version }: Subscriber) => `v${version}` },
    { key: "state", label: "Subscription", render: ({ state }: Subscriber) => <SubscriptionBadge state={state} /> },
    { key: "interval", label: "Pays", render: ({ interval }: Subscriber) => (interval === "YEAR" ? "Yearly" : "Monthly") },
    { key: "seats", label: "Seats", numeric: true, render: ({ seats }: Subscriber) => number(seats) },
  ],
} satisfies TableConfig<Subscriber>;
const subscriberSpec = specOf<Subscriber>(subscriberTable, ["number", "state"]);

function Subscribers({ plan: { code, name, number: latest } }: { plan: PlanDetail }) {
  const { can } = useSession();
  const linked = can("businesses.view");
  const config = useMemo<TableConfig<Subscriber>>(
    () => ({ ...subscriberTable, label: `Subscribers of ${name}`, path: `plans/${code}/subscribers`, ...(linked && { rowHref: ({ businessId }: Subscriber) => `/businesses/${businessId}` }) }),
    [code, name, linked],
  );
  const versions = Array.from({ length: Math.min(latest, 50) }, (_, index) => String(latest - index));
  return (
    <DataTable
      config={config}
      spec={subscriberSpec}
      filters={[
        { name: "number", label: "Version", options: versions.map((value) => ({ value, label: `v${value}` })) },
        { name: "state", label: "Subscription", options: states },
      ]}
    />
  );
}
