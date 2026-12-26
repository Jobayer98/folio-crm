"use client";
import { Package, Plus, Table2 } from "lucide-react";
import { DataTable, type Filter, type TableConfig, specOf } from "../../components/table/data-table";
import { Badge, Button, Callout, LinkButton, Metrics, PageHeader, Titled } from "../../components/ui";
import { failureText } from "../../lib/api";
import { date, number } from "../../lib/format";
import { Page, useSession } from "../shell/public";
import { usePlanActions } from "./actions";
import { type Plan, PlanBadge, planStatuses, priceText, trialText, useSummary } from "./data";

const price = (minor: number | null, currency: string) => <span className={minor === null ? "muted nowrap" : "nowrap"}>{priceText(minor, currency)}</span>;
const config: TableConfig<Plan> = {
  label: "Plans",
  path: "plans",
  exportName: "plans",
  defaultSort: "monthly",
  defaultSize: 25,
  search: "Search plans",
  rowKey: ({ code }) => code,
  rowName: ({ name }) => name,
  rowHref: ({ code }) => `/plans/${code}`,
  empty: { icon: Package, title: "No plans yet", text: "The first plans are set up on the server with the command pnpm billing:plans." },
  columns: [
    { key: "name", label: "Plan", sort: "name", render: ({ name, code }) => <Titled title={name} detail={code} /> },
    {
      key: "version",
      label: "Version",
      sort: "version",
      render: ({ number, draftNumber, status }) => (
        <span className="row nowrap">
          v{number}
          {draftNumber && status !== "DRAFT" && <Badge tone="warning">v{draftNumber} draft</Badge>}
        </span>
      ),
    },
    {
      key: "status",
      label: "Status",
      sort: "status",
      render: ({ status, isDefault, sample }) => (
        <span className="row-wrap">
          <PlanBadge status={status} />
          {isDefault && <Badge tone="plain">Default</Badge>}
          {sample && <Badge tone="plain">Sample</Badge>}
        </span>
      ),
    },
    { key: "monthly", label: "Per month", sort: "monthly", numeric: true, render: ({ monthlyMinor, currency }) => price(monthlyMinor, currency) },
    { key: "yearly", label: "Per year", sort: "yearly", numeric: true, render: ({ yearlyMinor, currency }) => price(yearlyMinor, currency) },
    { key: "trial", label: "Trial", sort: "trial", numeric: true, render: ({ trialDays }) => <span className="nowrap">{trialText(trialDays)}</span> },
    { key: "subscribers", label: "Subscribers", sort: "subscribers", numeric: true, render: ({ subscribers }) => number(subscribers) },
    { key: "updated", label: "Updated", sort: "updated", render: ({ updatedAt }) => <span className="nowrap">{date(updatedAt)}</span> },
  ],
};
const spec = specOf(config, ["status"]);
const filters: Filter[] = [{ name: "status", label: "Status", options: Object.entries(planStatuses).map(([value, { label }]) => ({ value, label })) }];

/** What Folio sells. */
export function PlansPage() {
  return (
    <Page title="Plans & Packages" permission="plans.view">
      <Offer />
    </Page>
  );
}

function Offer() {
  const { can } = useSession();
  const { menu, dialog } = usePlanActions();
  const summary = useSummary();
  const counts = summary.data?.data;
  return (
    <>
      <PageHeader
        title="Plans & Packages"
        description="What customers can buy, priced per seat. A new version never changes what existing subscribers have."
        actions={
          <>
            <LinkButton icon={Table2} href="/plans/compare">
              Compare plans
            </LinkButton>
            {can("plans.manage") && (
              <LinkButton icon={Plus} variant="primary" href="/plans/new">
                Create plan
              </LinkButton>
            )}
          </>
        }
      />
      {summary.isError && !counts ? (
        <Callout
          tone="danger"
          action={
            <Button small onClick={() => summary.refetch()} pending={summary.isFetching}>
              Try again
            </Button>
          }
        >
          The figures did not load. {failureText(summary.error)}
        </Callout>
      ) : (
        <Metrics
          label="Plans in numbers"
          items={[
            { label: "On sale", value: counts?.onSale, hint: "Active plans", href: "/plans?status=ACTIVE" },
            { label: "Drafts", value: counts?.drafts, hint: "Not visible to customers" },
            { label: "Current subscriptions", value: counts?.subscriptions, hint: "With trials" },
            { label: "On an older version", value: counts?.olderVersion, hint: "Keep their price" },
          ]}
        />
      )}
      {counts && counts.payments !== "LIVE" && (
        <Callout tone="neutral">
          {counts.payments === "TEST" ? "Payments run in Stripe's test mode: nobody is charged real money." : "This server has no Stripe keys, so no plan can be bought yet."}
        </Callout>
      )}
      <DataTable config={{ ...config, rowActions: menu }} spec={spec} filters={filters} />
      {dialog}
    </>
  );
}
