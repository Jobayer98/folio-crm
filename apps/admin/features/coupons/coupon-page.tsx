"use client";
import { Ban, CirclePlay, Pencil, TicketPercent } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useMemo } from "react";
import { DataTable, type TableConfig, specOf } from "../../components/table/data-table";
import { Badge, Button, Callout, ErrorState, KeyValues, LinkButton, NotFoundState, PageHeader, Panel, RefreshFailure } from "../../components/ui";
import { type Schema, isMissing } from "../../lib/api";
import { date, dateTime, money, plural } from "../../lib/format";
import { Page, PageSkeleton, useSession } from "../shell/public";
import { useCouponActions } from "./actions";
import { type Coupon, CouponBadge, discountText, durationText, useCoupon, usedText } from "./data";

type Use = Schema["OperatorCouponRedemption"];

/** One coupon: its terms and who used it. */
export function CouponPage() {
  const { couponId } = useParams<{ couponId: string }>();
  const { can } = useSession();
  const query = useCoupon(couponId, can("coupons.view"));
  const coupon = query.data;
  return (
    <Page title={coupon?.code ?? "Coupon"} permission="coupons.view" parent={{ label: "Coupons & Discounts", href: "/coupons" }}>
      {coupon ? (
        <>
          {query.isError && <RefreshFailure what="This coupon" error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />}
          <Terms coupon={coupon} />
        </>
      ) : query.isError ? (
        <div className="panel">
          {isMissing(query.error) ? <NotFoundState what="Coupon" back="/coupons" backLabel="Back to coupons" /> : <ErrorState error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />}
        </div>
      ) : (
        <PageSkeleton />
      )}
    </Page>
  );
}

function Terms({ coupon }: { coupon: Coupon }) {
  const { can } = useSession();
  const { manage, toggle, dialog } = useCouponActions();
  const { id, code, name, status, plans, validFrom, validUntil, maxUses, pending, saved, createdAt, updatedAt } = coupon;
  const enable = status === "DISABLED";
  return (
    <>
      <PageHeader
        title={code}
        description={name}
        badges={<CouponBadge status={status} />}
        actions={
          manage && (
            <>
              <LinkButton icon={Pencil} href={`/coupons/${id}/edit`}>
                Edit
              </LinkButton>
              <Button icon={enable ? CirclePlay : Ban} variant={enable ? "primary" : "danger-soft"} onClick={() => toggle(coupon)}>
                {enable ? "Enable" : "Disable"}
              </Button>
            </>
          )
        }
      />
      {pending > 0 && <Callout tone="neutral">{plural(pending, "use is", "uses are")} held for a checkout that is open now. An unpaid one is given back within a few hours.</Callout>}
      <Panel title="Terms">
        <KeyValues
          pairs={[
            ["Discount", discountText(coupon)],
            ["Applies to", durationText(coupon)],
            ["Valid", `${date(validFrom)} to ${date(validUntil)}, both days included (UTC)`],
            ["Used", maxUses === null ? `${usedText(coupon)}, no limit` : usedText(coupon)],
            ["Money saved", saved.length === 0 ? "Nothing yet" : `${saved.map(({ currency, amountMinor }) => money(amountMinor, currency)).join(" and ")} on paid invoices`],
            [
              "Plans",
              <span key="plans" className="row-wrap">
                {plans.map((plan) => (can("plans.view") ? <Link key={plan.code} href={`/plans/${plan.code}`}>{plan.name}</Link> : <span key={plan.code}>{plan.name}</span>))}
              </span>,
            ],
            ["Created", dateTime(createdAt)],
            ...(updatedAt === createdAt ? [] : ([["Changed", dateTime(updatedAt)]] as const)),
          ]}
        />
      </Panel>
      <h2 className="section-title">Used by</h2>
      <Uses coupon={coupon} linked={can("businesses.view")} />
      {dialog}
    </>
  );
}

const usesTable = {
  label: "Uses",
  path: "",
  defaultSort: "-redeemed",
  defaultSize: 25,
  search: "Search businesses",
  rowKey: ({ businessId }: Use) => businessId,
  rowName: ({ name }: Use) => name,
  empty: { icon: TicketPercent, title: "Not used yet", text: "Businesses that buy a plan with this code appear here." },
  columns: [
    { key: "name", label: "Business", sort: "name", render: ({ name }: Use) => <strong className="medium">{name}</strong> },
    { key: "plan", label: "Bought", render: ({ planName }: Use) => planName },
    { key: "redeemed", label: "Used on", sort: "redeemed", render: ({ redeemedAt }: Use) => <span className="nowrap">{date(redeemedAt)}</span> },
    { key: "running", label: "Discount", render: ({ running }: Use) => <Badge tone={running ? "success" : "neutral"}>{running ? "Running" : "Over"}</Badge> },
  ],
} satisfies TableConfig<Use>;
const usesSpec = specOf<Use>(usesTable, []);

function Uses({ coupon: { id, code }, linked }: { coupon: Coupon; linked: boolean }) {
  const config = useMemo<TableConfig<Use>>(
    () => ({ ...usesTable, label: `Uses of ${code}`, path: `coupons/${id}/redemptions`, ...(linked && { rowHref: ({ businessId }: Use) => `/businesses/${businessId}/subscription` }) }),
    [id, code, linked],
  );
  return <DataTable config={config} spec={usesSpec} filters={[]} />;
}
