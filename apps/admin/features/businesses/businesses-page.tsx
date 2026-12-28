"use client";
import { Building2 } from "lucide-react";
import { BusinessStatusBadge, SubscriptionBadge, businessStatuses, subscriptionStates } from "../../components/business-status";
import { DataTable, type Filter, type TableConfig, specOf } from "../../components/table/data-table";
import { Button, Callout, Metrics, PageHeader, Person } from "../../components/ui";
import { failureText } from "../../lib/api";
import { date, number, relative } from "../../lib/format";
import { Page } from "../shell/public";
import { useBusinessActions } from "./actions";
import { type Business, useSummary } from "./data";

const none = <span className="muted">—</span>;
const config: TableConfig<Business> = {
  label: "Businesses",
  path: "businesses",
  exportName: "businesses",
  defaultSort: "-registered",
  defaultSize: 25,
  search: "Search name, owner or ID",
  dateLabel: "Registered",
  rowKey: ({ id }) => id,
  rowName: ({ name }) => name,
  rowHref: ({ id }) => `/businesses/${id}`,
  empty: { icon: Building2, title: "No businesses yet", text: "A business appears here when someone creates a workspace." },
  columns: [
    { key: "name", label: "Business", sort: "name", render: ({ name, owner }) => <Person square name={name} detail={owner?.email ?? "No active Owner"} /> },
    { key: "owner", label: "Owner", sort: "owner", render: ({ owner }) => owner?.name ?? none },
    { key: "plan", label: "Plan", sort: "plan", render: ({ planName }) => (planName ? <span className="nowrap">{planName}</span> : none) },
    { key: "members", label: "Members", sort: "members", numeric: true, render: ({ members }) => number(members) },
    { key: "status", label: "Business status", sort: "status", render: ({ status }) => <BusinessStatusBadge status={status} /> },
    { key: "subscription", label: "Subscription", sort: "subscription", render: ({ subscription }) => <SubscriptionBadge state={subscription} /> },
    { key: "registered", label: "Registered", sort: "registered", render: ({ registeredAt }) => <span className="nowrap">{date(registeredAt)}</span> },
    { key: "activity", label: "Last activity", sort: "activity", render: ({ lastActivityAt }) => (lastActivityAt ? <span className="nowrap">{relative(lastActivityAt)}</span> : none) },
  ],
};
const spec = specOf(config, ["plan", "status", "subscription"]);
const choices = (labels: Record<string, { label: string }>) => Object.entries(labels).map(([value, { label }]) => ({ value, label }));

/** Every customer of the platform. */
export function BusinessesPage() {
  return (
    <Page title="Businesses" permission="businesses.view">
      <Directory />
    </Page>
  );
}

function Directory() {
  const { menu, dialog } = useBusinessActions();
  const summary = useSummary();
  const counts = summary.data?.data;
  const filters: Filter[] = [
    { name: "plan", label: "Plan", options: (counts?.plans ?? []).map(({ code, name }) => ({ value: code, label: name })) },
    { name: "status", label: "Business status", options: choices(businessStatuses) },
    { name: "subscription", label: "Subscription", options: choices(subscriptionStates) },
  ];
  return (
    <>
      <PageHeader title="Businesses" description="Every customer of the platform, with what they pay for and who is in it." />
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
          label="Businesses in numbers"
          items={[
            { label: "All businesses", value: counts?.all, hint: counts?.erasing ? `${number(counts.erasing)} being erased` : undefined, href: "/businesses" },
            { label: "Active", value: counts?.active, hint: "Business status", href: "/businesses?status=ACTIVE" },
            { label: "Suspended", value: counts?.suspended, hint: "Access closed", href: "/businesses?status=SUSPENDED" },
            { label: "In trial", value: counts?.trialing, hint: counts && `${number(counts.trialsEndingSoon)} end within 7 days`, href: "/businesses?subscription=TRIALING" },
            { label: "Past due", value: counts?.pastDue, hint: "Payment missing", href: "/businesses?subscription=PAST_DUE" },
          ]}
        />
      )}
      <DataTable config={{ ...config, rowActions: menu }} spec={spec} filters={filters} />
      {dialog}
    </>
  );
}
