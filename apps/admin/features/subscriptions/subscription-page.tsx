"use client";
import { ArrowUpDown, Building2, CalendarClock, ChevronDown, CircleCheck, CirclePause, CirclePlay, CircleX, Clock, Hourglass, Lock, type LucideIcon, TriangleAlert, Undo2 } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import type { ReactNode } from "react";
import { BusinessStatusBadge } from "../../components/business-status";
import { Menu } from "../../components/overlays";
import { Badge, Button, Callout, ErrorState, KeyValues, LinkButton, NotFoundState, PageHeader, Panel, RefreshFailure, State, Timeline, type Tone } from "../../components/ui";
import { isMissing } from "../../lib/api";
import { date, dateTime, money, number, plural } from "../../lib/format";
import { failureWords, methodText } from "../billing/public";
import { discountText } from "../coupons/public";
import { Page, PageSkeleton, useSession } from "../shell/public";
import { useSubscriptionActions } from "./actions";
import { type SubscriptionDetail, type SubscriptionEvent, SubscriptionStatus, billedText, categories, periodOf, planText, useSubscription } from "./data";

/** One subscription: what it is, what comes next and how it got there. */
export function SubscriptionPage() {
  const { businessId } = useParams<{ businessId: string }>();
  const { can } = useSession();
  const query = useSubscription(businessId, can("subscriptions.view"));
  const subscription = query.data;
  return (
    <Page title={subscription ? `Subscription · ${subscription.businessName}` : "Subscription"} permission="subscriptions.view" parent={{ label: "Subscriptions", href: "/subscriptions" }}>
      {subscription ? (
        <>
          {query.isError && <RefreshFailure what="This subscription" error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />}
          <Details subscription={subscription} />
        </>
      ) : query.isError ? (
        <div className="panel">
          {isMissing(query.error) ? (
            <NotFoundState what="Subscription" back="/subscriptions" backLabel="Back to subscriptions" />
          ) : (
            <ErrorState error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />
          )}
        </div>
      ) : (
        <PageSkeleton />
      )}
    </Page>
  );
}

function Details({ subscription }: { subscription: SubscriptionDetail }) {
  const { can } = useSession();
  const { manage, entries, open, dialog } = useSubscriptionActions();
  const { businessId, businessName, interval, seats, events } = subscription;
  const items = entries(subscription);
  return (
    <>
      <PageHeader
        title={businessName}
        description={`${planText(subscription)}, billed ${billedText(interval)} for ${plural(seats, "seat")}`}
        badges={<SubscriptionStatus subscription={subscription} />}
        actions={
          <>
            {can("businesses.view") && (
              <LinkButton icon={Building2} href={`/businesses/${businessId}`}>
                View business
              </LinkButton>
            )}
            {items.length > 0 && (
              <Menu
                label="Manage subscription"
                items={items}
                trigger={
                  <Button icon={ChevronDown} variant="primary">
                    Manage subscription
                  </Button>
                }
              />
            )}
          </>
        }
      />
      <Banners subscription={subscription} act={manage ? open : undefined} />
      <div className="grid cols-main align-start">
        <div className="stack">
          <Summary subscription={subscription} />
          <Renewal subscription={subscription} />
        </div>
        <Panel title="Timeline">{events.length ? <Timeline items={events.map(eventItem)} /> : <State icon={Clock} title="Nothing yet" />}</Panel>
      </div>
      {dialog}
    </>
  );
}

/** What someone has to know before they decide anything here. */
function Banners({ subscription, act }: { subscription: SubscriptionDetail; act: ReturnType<typeof useSubscriptionActions>["open"] | undefined }) {
  const { can } = useSession();
  const { pending, planned, ending, status, readOnly, nextAt, unpaid, actions, currency } = subscription;
  return (
    <>
      {pending && <Callout tone="warning">A change was sent and Stripe has not confirmed it. This page shows the result by itself. Until then nothing else can be changed.</Callout>}
      {planned && (
        <Callout
          tone="info"
          icon={CalendarClock}
          action={
            act &&
            actions.includes("REMOVE_CHANGE") && (
              <Button small icon={Undo2} onClick={() => act("remove", subscription)}>
                Remove
              </Button>
            )
          }
        >
          <strong>A change is planned.</strong> It moves to {planText(planned)}, billed {billedText(planned.interval)}, on {date(planned.at)} for {money(planned.amountMinor, currency)} a {periodOf(planned.interval)}.
        </Callout>
      )}
      {ending && nextAt && (
        <Callout
          tone="warning"
          icon={CircleX}
          action={
            act &&
            actions.includes("KEEP") && (
              <Button small icon={Undo2} onClick={() => act("keep", subscription)}>
                Keep
              </Button>
            )
          }
        >
          <strong>It ends on {date(nextAt)}.</strong> Everything works until then, and it does not renew.
        </Callout>
      )}
      {unpaid && (
        <Callout
          tone="warning"
          action={
            can("billing.view") && (
              <LinkButton small href={`/billing/invoices/${unpaid.invoiceId}`}>
                View invoice
              </LinkButton>
            )
          }
        >
          <strong>{money(unpaid.amountMinor, unpaid.currency)} is unpaid</strong> on {plural(unpaid.invoices, "open invoice")}.
        </Callout>
      )}
      {readOnly && <Callout tone={status === "PAST_DUE" ? "danger" : "neutral"} icon={Lock}>{readOnlyText[status] ?? "The business is read-only."}</Callout>}
    </>
  );
}
const readOnlyText: Partial<Record<SubscriptionDetail["status"], string>> = {
  PAST_DUE: "The business is read-only, because its last payment is still missing. It can make changes again once that is paid.",
  PAUSED: "The business is read-only and nothing is charged while the subscription is paused.",
  CANCELED: "The business is read-only, because its subscription has ended.",
  EXPIRED: "The business is read-only, because its trial ended without a plan.",
};

function Summary({ subscription }: { subscription: SubscriptionDetail }) {
  const { can } = useSession();
  const { businessId, businessName, businessStatus, ownerEmail, planCode, priceMinor, currency, interval, seats, addons, coupon, startedAt, mrrMinor } = subscription;
  const period = periodOf(interval);
  return (
    <Panel title="Summary">
      <KeyValues
        pairs={[
          ["Business", can("businesses.view") ? <Link key="business" href={`/businesses/${businessId}`}>{businessName}</Link> : businessName],
          ["Business status", <BusinessStatusBadge key="status" status={businessStatus} />],
          ...(ownerEmail ? ([["Owner", ownerEmail]] as const) : []),
          ["Plan", can("plans.view") ? <Link key="plan" href={`/plans/${planCode}`}>{planText(subscription)}</Link> : planText(subscription)],
          ["Price", `${money(priceMinor, currency)} per seat a ${period}`],
          ["Seats", number(seats)],
          ["Add-ons", addons.length ? <Extras key="addons" subscription={subscription} /> : "None"],
          [
            "Coupon",
            coupon ? (
              <span key="coupon">
                {can("coupons.view") ? <Link className="mono" href={`/coupons/${coupon.id}`}>{coupon.code}</Link> : <span className="mono">{coupon.code}</span>} {discountText(coupon)}
                {coupon.endsAt && <span className="muted"> until {date(coupon.endsAt)}</span>}
              </span>
            ) : (
              "None"
            ),
          ],
          ["MRR", money(mrrMinor, currency)],
          ["Customer since", date(startedAt)],
        ]}
      />
    </Panel>
  );
}
const Extras = ({ subscription: { addons, currency, interval } }: { subscription: SubscriptionDetail }) => (
  <>
    {addons.map(({ name, quantity, priceMinor }) => (
      <span key={name} className="block">
        {quantity === 1 ? name : `${number(quantity)} × ${name}`} <span className="muted">{money(priceMinor * quantity, currency)} a {periodOf(interval)}</span>
      </span>
    ))}
  </>
);

function Renewal({ subscription: { renewal, status, ending, nextAt, currency, periodEndsAt } }: { subscription: SubscriptionDetail }) {
  if (!renewal) {
    const text: Record<SubscriptionDetail["status"], string> = {
      TRIALING: `Nothing is charged by itself after the trial${nextAt ? ` ends on ${date(nextAt)}` : ""}. The business has to choose a plan.`,
      ACTIVE: ending ? "It does not renew, because a cancellation is planned." : "Stripe has not said yet when it renews.",
      PAST_DUE: "The next renewal is known once the open invoice is paid.",
      PAUSED: "It does not renew while it is paused.",
      CANCELED: "It does not renew, because it has ended.",
      EXPIRED: "It does not renew, because the trial has ended.",
    };
    return (
      <Panel title="Next renewal">
        <p className="small secondary">{text[status]}</p>
        {status === "CANCELED" && periodEndsAt && new Date(periodEndsAt) > new Date() && <p className="small muted">The last payment was for the time until {date(periodEndsAt)}.</p>}
      </Panel>
    );
  }
  const { at, amountMinor, discountMinor, differenceMinor, method, cardLast4 } = renewal;
  const amount = (minor: number) => money(minor, currency).replace("-", "−");
  const total = Math.max(0, amountMinor - discountMinor) + differenceMinor;
  const parts = [discountMinor > 0 && `less ${amount(discountMinor)} with the coupon`, differenceMinor !== 0 && `with ${amount(differenceMinor)} for the plan change in this period`].filter(Boolean);
  return (
    <Panel title="Next renewal" footer={<span className="small muted">Before tax. Stripe writes the invoice on that day.</span>}>
      <KeyValues
        pairs={[
          ["Date", dateTime(at)],
          [
            "Amount",
            <span key="amount">
              {amount(total)}
              {parts.length > 0 && (
                <span className="xsmall muted block">
                  {amount(amountMinor)} {parts.join(", ")}
                </span>
              )}
            </span>,
          ],
          ["Payment method", method || cardLast4 ? `${methodText({ method, cardBrand: cardLast4 ? method : null, cardLast4 })}, used last time` : "Not known before the first payment"],
        ]}
      />
    </Panel>
  );
}

const marks: Record<SubscriptionEvent["kind"], { title: string; icon: LucideIcon; tone: Tone }> = {
  TRIAL_STARTED: { title: "Trial started", icon: Hourglass, tone: "info" },
  TRIAL_EXTENDED: { title: "Trial extended", icon: Hourglass, tone: "info" },
  TRIAL_REOPENED: { title: "Trial reopened", icon: Hourglass, tone: "info" },
  TRIAL_ENDED: { title: "Trial ended", icon: Lock, tone: "neutral" },
  STARTED: { title: "Subscription started", icon: CircleCheck, tone: "success" },
  PLAN_CHANGED: { title: "Plan changed", icon: ArrowUpDown, tone: "neutral" },
  CHANGE_PLANNED: { title: "Plan change planned", icon: CalendarClock, tone: "neutral" },
  CHANGE_REMOVED: { title: "Planned change removed", icon: Undo2, tone: "neutral" },
  PAYMENT_FAILED: { title: "Payment failed", icon: TriangleAlert, tone: "warning" },
  RECOVERED: { title: "Payment received", icon: CircleCheck, tone: "success" },
  LOCKED: { title: "Read-only for a missing payment", icon: Lock, tone: "danger" },
  PAUSED: { title: "Paused", icon: CirclePause, tone: "neutral" },
  RESUMED: { title: "Resumed", icon: CirclePlay, tone: "success" },
  CANCEL_PLANNED: { title: "Cancellation planned", icon: CircleX, tone: "warning" },
  CANCEL_REMOVED: { title: "Cancellation removed", icon: Undo2, tone: "success" },
  CANCELED: { title: "Canceled", icon: CircleX, tone: "neutral" },
};
const failures: Record<string, string> = {
  NOT_CARRIED_OUT: "It never arrived at Stripe",
  NOT_SENT: "Stripe could not be reached",
  NO_PAYMENT_METHOD: "No payment method is saved",
  PAYMENT_DECLINED: "The payment did not go through",
  VERSION_CONFLICT: "The subscription had changed at Stripe",
};
function eventItem({ id, kind, state, from, to, interval, prorationMinor, currency, days, at, category, reason, by, failureCode, occurredAt }: SubscriptionEvent) {
  const { title, icon, tone } = marks[kind];
  const billed = interval ? `, billed ${billedText(interval)}` : "";
  const facts = [
    from && to && from !== to ? `${from} → ${to}${billed}` : to && `${to}${billed}`,
    prorationMinor !== null && currency && `${money(prorationMinor, currency).replace("-", "−")} added to the next invoice`,
    days !== null && `${number(days)} days`,
    at && `${kind === "CANCEL_PLANNED" ? "Ends" : kind === "CHANGE_PLANNED" ? "From" : "Until"} ${date(at)}`,
    category && categories[category],
  ].filter(Boolean);
  const lines: ReactNode[] = [
    state === "FAILED" && failureCode && `Not done. ${failures[failureCode] ?? failureWords(failureCode)}.`,
    facts.join(" · "),
    reason && `“${reason}”`,
    `${dateTime(occurredAt)}${by ? ` · ${by}` : ""}`,
  ].filter(Boolean);
  return {
    key: id,
    icon: state === "FAILED" ? CircleX : icon,
    tone: state === "FAILED" ? ("danger" as const) : tone,
    title: (
      <span className="row-wrap">
        {title}
        {state === "SENDING" && <Badge tone="warning">Waiting for Stripe</Badge>}
        {state === "FAILED" && <Badge tone="danger">Failed</Badge>}
      </span>
    ),
    meta: lines.map((line, index) => (
      // biome-ignore lint/suspicious/noArrayIndexKey: the lines of one entry never change their order.
      <span key={index} className="block">
        {line}
      </span>
    )),
  };
}
