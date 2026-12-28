"use client";
import { Repeat } from "lucide-react";
import { BusinessStatusBadge } from "../../components/business-status";
import { DataTable, type Filter, type TableConfig, specOf } from "../../components/table/data-table";
import { Metrics, PageHeader, Person, RefreshFailure } from "../../components/ui";
import { money, number } from "../../lib/format";
import { Page } from "../shell/public";
import { useSubscriptionActions } from "./actions";
import { type Subscription, SubscriptionStatus, nextText, statuses, useSummary } from "./data";

const table: TableConfig<Subscription> = {
  label: "Subscriptions",
  path: "subscriptions",
  exportName: "subscriptions",
  defaultSort: "-mrr",
  defaultSize: 25,
  search: "Search businesses",
  dateLabel: "Next date",
  dateAhead: true,
  rowKey: ({ businessId }) => businessId,
  rowName: ({ businessName }) => businessName,
  rowHref: ({ businessId }) => `/subscriptions/${businessId}`,
  empty: { icon: Repeat, title: "No subscriptions yet", text: "Every business gets one with its trial." },
  columns: [
    { key: "business", label: "Business", sort: "business", render: ({ businessName, seats }) => <Person square name={businessName} detail={`${number(seats)} ${seats === 1 ? "seat" : "seats"}`} /> },
    {
      key: "plan",
      label: "Plan",
      sort: "plan",
      render: ({ planName, planVersion }) => (
        <span className="nowrap">
          {planName} <span className="muted">v{planVersion}</span>
        </span>
      ),
    },
    { key: "interval", label: "Interval", sort: "interval", render: ({ interval }) => (interval === "YEAR" ? "Yearly" : "Monthly") },
    { key: "status", label: "Subscription", sort: "status", render: (row) => <SubscriptionStatus subscription={row} /> },
    { key: "mrr", label: "MRR", sort: "mrr", numeric: true, render: ({ mrrMinor, currency }) => money(mrrMinor, currency) },
    { key: "next", label: "Next date", sort: "next", render: (row) => <span className="nowrap">{nextText(row) ?? <span className="muted">—</span>}</span> },
    { key: "business-status", label: "Business status", render: ({ businessStatus }) => <BusinessStatusBadge status={businessStatus} /> },
  ],
};
const spec = specOf(table, ["status", "plan", "interval"]);

/** What each business pays for, separate from whether the business is active. */
export function SubscriptionsPage() {
  return (
    <Page title="Subscriptions" permission="subscriptions.view">
      <Directory />
    </Page>
  );
}

function Directory() {
  const { menu, dialog } = useSubscriptionActions();
  const summary = useSummary();
  const counts = summary.data;
  const filters: Filter[] = [
    { name: "status", label: "Status", options: Object.entries(statuses).map(([value, { label }]) => ({ value, label })) },
    { name: "plan", label: "Plan", options: (counts?.plans ?? []).map(({ code, name }) => ({ value: code, label: name })) },
    { name: "interval", label: "Interval", options: [{ value: "MONTH", label: "Monthly" }, { value: "YEAR", label: "Yearly" }] },
  ];
  // Currencies cannot be added up, so the largest is the figure and the others stand below it.
  const [most, ...others] = [...(counts?.mrr ?? [])].filter(({ mrrMinor }) => mrrMinor > 0).sort((a, b) => b.mrrMinor - a.mrrMinor);
  return (
    <>
      <PageHeader title="Subscriptions" description="What each business pays for. A subscription does not suspend or restore a business." />
      {summary.isError && <RefreshFailure what="The figures" error={summary.error} onRetry={() => summary.refetch()} retrying={summary.isFetching} />}
      {(counts || !summary.isError) && (
        <Metrics
          label="Subscriptions in numbers"
          items={[
            { label: "MRR", value: counts && (most ? money(most.mrrMinor, most.currency) : null), hint: counts && (others.length ? `and ${others.map(({ mrrMinor, currency }) => money(mrrMinor, currency)).join(", ")}` : most ? "Active and past due" : "Nothing sold yet") },
            { label: "Active", value: counts?.active, hint: counts?.ending ? `${number(counts.ending)} ending` : undefined, href: "/subscriptions?status=ACTIVE" },
            { label: "In trial", value: counts?.trialing, href: "/subscriptions?status=TRIALING" },
            { label: "Past due", value: counts?.pastDue, href: "/subscriptions?status=PAST_DUE" },
            { label: "Paused", value: counts?.paused, href: "/subscriptions?status=PAUSED" },
            { label: "Canceled or expired", value: counts && counts.canceled + counts.expired, href: "/subscriptions?status=CANCELED,EXPIRED" },
          ]}
        />
      )}
      <DataTable config={{ ...table, rowActions: menu }} spec={spec} filters={filters} />
      {dialog}
    </>
  );
}
