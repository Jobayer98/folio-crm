"use client";
import { Plus, TicketPercent } from "lucide-react";
import { DataTable, type Filter, type TableConfig, specOf } from "../../components/table/data-table";
import { LinkButton, Metrics, PageHeader, RefreshFailure, Titled } from "../../components/ui";
import { date } from "../../lib/format";
import { Page } from "../shell/public";
import { useCouponActions } from "./actions";
import { type Coupon, CouponBadge, couponStatuses, discountText, durationText, usedText, useSummary } from "./data";

const config: TableConfig<Coupon> = {
  label: "Coupons",
  path: "coupons",
  exportName: "coupons",
  defaultSort: "-created",
  defaultSize: 25,
  search: "Search code or name",
  rowKey: ({ id }) => id,
  rowName: ({ code }) => code,
  rowHref: ({ id }) => `/coupons/${id}`,
  empty: { icon: TicketPercent, title: "No coupons yet", text: "A coupon gives a business a discount when it enters the code at checkout." },
  columns: [
    { key: "code", label: "Code", sort: "code", render: ({ code, name }) => <Titled title={code} detail={name} mono /> },
    { key: "discount", label: "Discount", sort: "discount", render: (coupon) => <span className="nowrap">{discountText(coupon)}</span> },
    { key: "duration", label: "Applies to", render: (coupon) => <span className="nowrap">{durationText(coupon)}</span> },
    { key: "until", label: "Valid until", sort: "until", render: ({ validUntil }) => <span className="nowrap">{date(validUntil)}</span> },
    { key: "used", label: "Used", sort: "used", numeric: true, render: (coupon) => <span className="nowrap">{usedText(coupon)}</span> },
    { key: "plans", label: "Plans", render: ({ plans }) => plans.map(({ name }) => name).join(", ") },
    { key: "status", label: "Status", sort: "status", render: ({ status }) => <CouponBadge status={status} /> },
    { key: "from", label: "Valid from", hidden: true, render: ({ validFrom }) => <span className="nowrap">{date(validFrom)}</span> },
    { key: "created", label: "Created", sort: "created", hidden: true, render: ({ createdAt }) => <span className="nowrap">{date(createdAt)}</span> },
  ],
};
const spec = specOf(config, ["status", "kind"]);
const filters: Filter[] = [
  { name: "status", label: "Status", options: Object.entries(couponStatuses).map(([value, { label }]) => ({ value, label })) },
  { name: "kind", label: "Type", options: [{ value: "PERCENT", label: "Percentage" }, { value: "AMOUNT", label: "Fixed amount" }] },
];

/** Discounts for a code. */
export function CouponsPage() {
  return (
    <Page title="Coupons & Discounts" permission="coupons.view">
      <Codes />
    </Page>
  );
}

function Codes() {
  const { manage, menu, dialog } = useCouponActions();
  const summary = useSummary();
  const counts = summary.data?.data;
  return (
    <>
      <PageHeader
        title="Coupons & Discounts"
        description="Codes that a business can enter when it buys a plan."
        actions={
          manage && (
            <LinkButton icon={Plus} variant="primary" href="/coupons/new">
              Create coupon
            </LinkButton>
          )
        }
      />
      {summary.isError && <RefreshFailure what="The figures" error={summary.error} onRetry={() => summary.refetch()} retrying={summary.isFetching} />}
      {(counts || !summary.isError) && (
        <Metrics
          label="Coupons in numbers"
          items={[
            { label: "Usable now", value: counts?.active, hint: "Active coupons", href: "/coupons?status=ACTIVE" },
            { label: "Scheduled", value: counts?.scheduled, hint: "Start later", href: "/coupons?status=SCHEDULED" },
            { label: "Uses", value: counts?.used, hint: "Of all coupons" },
            { label: "Subscriptions with a discount", value: counts?.discounted, hint: "Running now" },
          ]}
        />
      )}
      <DataTable config={{ ...config, rowActions: menu }} spec={spec} filters={filters} />
      {dialog}
    </>
  );
}
