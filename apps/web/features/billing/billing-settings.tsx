"use client";
import { UNLIMITED } from "@folio/contracts/billing";
import { ExternalLink, Info } from "lucide-react";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { HiddenPage } from "../../components/shared/hidden-page";
import { LoadingStatus } from "../../components/shared/loading-status";
import { PageHeader } from "../../components/shared/page-header";
import { BadgeSkeleton, ButtonSkeleton, TextSkeleton, times } from "../../components/shared/skeletons";
import { Toast } from "../../components/shared/toast";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Spinner } from "../../components/ui/spinner";
import { formatDay } from "../engagement/public";
import { failureMessage, failureReference, failureScope, useMembership, useWorkspaceId, useWorkspaceSettings } from "../tenancy/public";
import { billingApi, type Billing } from "./api";
import { Invoices, InvoicesSkeleton } from "./invoices";
import { count, discountText, formatMinor, gain, includedIn, interval, meterLabel, seatPrice, stateBadge } from "./labels";
import { LostModules } from "./lost-modules";
import { PlanDialog } from "./plan-dialog";
import { useBilling, useProviderPage } from "./queries";

export const billingDescription = "Your plan, seats and usage. You pay on the payment provider's secure pages; Folio never sees card numbers.";

/** How long the page waits for a payment to be confirmed before it says that this one takes longer. */
const PATIENCE_MS = 2 * 60_000;

function Panel({ id, title, aside, children }: { id: string; title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="min-w-0 rounded-surface border border-border-subtle bg-surface">
      <div className="flex min-h-12 items-center justify-between gap-3 border-b border-border-subtle px-5 py-2.5">
        <h3 id={id} className="m-0 text-sm font-semibold text-ink">
          {title}
        </h3>
        {aside}
      </div>
      <div className="grid gap-4 p-5">{children}</div>
    </section>
  );
}

const columns = "grid grid-cols-1 items-start gap-4 md:grid-cols-2";

export function BillingSkeleton() {
  return (
    <div className="grid min-w-0 max-w-record gap-6">
      <div className={columns}>
        <Panel id="plan-loading" title="Plan" aside={<BadgeSkeleton />}>
          <div className="grid gap-1">
            <TextSkeleton line="h-7" className="w-28" />
            <TextSkeleton className="w-56" />
          </div>
          <TextSkeleton className="w-40" />
          <ButtonSkeleton className="w-36" />
        </Panel>
        <Panel id="usage-loading" title="Usage">
          <TextSkeleton className="w-full" />
          {times(4).map((row) => (
            <TextSkeleton key={row} className="w-48" />
          ))}
        </Panel>
      </div>
      <section className="grid gap-3">
        <h3 className="m-0 text-base font-semibold text-ink">Invoices</h3>
        <InvoicesSkeleton />
      </section>
    </div>
  );
}

/** Settings → Billing: what the workspace has, uses and paid. Owners go from here to the payment provider's pages. */
export function BillingSettings() {
  const workspaceId = useWorkspaceId();
  const pathname = usePathname();
  const returned = useSearchParams().get("checkout") === "done";
  const [waiting, setWaiting] = useState(returned);
  const [late, setLate] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const membership = useMembership(workspaceId);
  const allowed = Boolean(membership.data?.billingEnabled && membership.data.permissions.includes("billing.read"));
  const settings = useWorkspaceSettings(workspaceId);
  const billing = useBilling(workspaceId, allowed, waiting && !late);

  // The address says once that a payment was made. A reload or a bookmark must not wait for it again.
  useEffect(() => {
    if (returned) window.history.replaceState(null, "", pathname);
  }, [returned, pathname]);
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setTimeout(() => setLate(true), PATIENCE_MS);
    return () => window.clearTimeout(timer);
  }, [waiting]);
  const state = billing.data?.state;
  const { refetch: refetchMembership } = membership;
  useEffect(() => {
    if (!waiting || state === undefined || state === "TRIALING" || state === "LOCKED" || state === "PAUSED") return;
    setWaiting(false);
    setToast("Payment confirmed");
    // The membership also says whether the workspace is read-only.
    void refetchMembership();
  }, [waiting, state, refetchMembership]);

  if (membership.data && !allowed) return <HiddenPage />;
  const zone = settings.data?.timezone;
  const change = billing.data?.plannedChange;
  const failed = [membership, settings, billing].find((query) => failureScope(query) === "load");
  return (
    <div className="grid min-w-0 max-w-record gap-6">
      <PageHeader level={2} title="Billing" description={billingDescription} />
      {failed ? (
        <ErrorState message={failureMessage(failed.error)} requestId={failureReference(failed.error)} onRetry={() => void failed.refetch()} />
      ) : !billing.data || !zone ? (
        <div aria-busy="true">
          <LoadingStatus label="Loading billing" />
          <BillingSkeleton />
        </div>
      ) : (
        <>
          {failureScope(billing) === "refresh" && <RefreshFailure requestId={failureReference(billing.error)} onRetry={() => void billing.refetch()} />}
          {waiting && (
            <div role="status" className="flex items-start gap-3 rounded-surface border border-info/30 bg-info-tint px-4 py-3 text-sm text-ink">
              {late ? <Info className="mt-0.5 size-4 shrink-0 text-info" aria-hidden="true" /> : <Spinner />}
              {late
                ? "The payment provider hasn't confirmed the payment yet. If you paid, there is nothing more to do. The new plan shows here once it is confirmed."
                : "Waiting for the payment provider to confirm the payment. This usually takes less than a minute."}
            </div>
          )}
          {change && change.lostModules.length > 0 && (
            <LostModules
              workspaceId={workspaceId}
              planName={change.planName}
              modules={change.lostModules}
              title={`The plan changes to ${change.planName} on ${formatDay(change.at, zone)}`}
              before="before that day"
            />
          )}
          <div className={columns}>
            <PlanPanel
              billing={billing.data}
              zone={zone}
              canManage={Boolean(membership.data?.permissions.includes("billing.manage"))}
              waiting={waiting && !late}
            />
            <UsagePanel billing={billing.data} zone={zone} />
          </div>
          <Invoices zone={zone} trial={billing.data.state === "TRIALING"} />
        </>
      )}
      <Toast message={toast} onDismiss={() => setToast(null)} />
    </div>
  );
}

/** The date that matters in each state. */
function nextDate(billing: Billing): { label: string; at: string | null } {
  switch (billing.state) {
    case "TRIALING":
      return { label: "Trial ends", at: billing.trialEndsAt };
    case "ACTIVE":
      return { label: "Renews", at: billing.periodEndsAt };
    case "PAST_DUE":
      return { label: "Read-only from", at: billing.graceEndsAt };
    case "CANCELING":
      return { label: "Ends", at: billing.periodEndsAt };
    default:
      return { label: "", at: null };
  }
}

function PlanPanel({ billing, zone, canManage, waiting }: { billing: Billing; zone: string; canManage: boolean; waiting: boolean }) {
  const workspaceId = useWorkspaceId();
  const [choosing, setChoosing] = useState(false);
  const portal = useProviderPage(() => billingApi.portal(workspaceId));
  const { plan, state, hasPaymentAccount, addons, discount, plannedChange } = billing;
  const extraSeats = addons.reduce((sum, { entitlement, amount, quantity }) => (entitlement === "seats" ? sum + amount * quantity : sum), 0);
  // The price is per seat of the plan; seats from add-ons have their own price.
  const planSeats = billing.seats.limit === UNLIMITED ? UNLIMITED : billing.seats.limit - extraSeats;
  const badge = stateBadge[state];
  const next = nextDate(billing);
  const unpaid = state === "TRIALING" || state === "LOCKED";
  // A subscription that runs is changed at the provider; a second one would be refused.
  const canChoose = state !== "PAUSED" && (unpaid || !hasPaymentAccount);
  return (
    <Panel id="billing-plan" title="Plan" aside={<Badge tone={badge.tone}>{badge.label}</Badge>}>
      <div className="grid gap-1">
        <span className="text-lg font-semibold text-ink [overflow-wrap:anywhere]">{plan.name}</span>
        <span className="text-ink-muted tabular-nums">
          {seatPrice(plan)}
          {!unpaid && ` · ${count(planSeats)} ${planSeats === 1 ? "seat" : "seats"}`}
        </span>
        {plan.sample && <span className="text-meta text-ink-subtle">Sample plan, price and limits. Pricing isn't decided yet.</span>}
      </div>
      {addons.length > 0 && (
        <div className="grid gap-1.5">
          <span id="billing-addons" className="text-xs text-ink-subtle">
            Add-ons
          </span>
          <ul aria-labelledby="billing-addons" className="m-0 grid list-none gap-1.5 p-0">
            {addons.map((addon) => (
              <li key={addon.id} className="flex items-baseline justify-between gap-4">
                <span className="grid min-w-0">
                  <span className="text-ink [overflow-wrap:anywhere]">{addon.quantity > 1 ? `${count(addon.quantity)} × ${addon.name}` : addon.name}</span>
                  <span className="text-meta text-ink-subtle">{gain(addon, addon.quantity)}</span>
                </span>
                <span className="shrink-0 text-ink-muted tabular-nums">
                  {formatMinor(addon.priceMinor * addon.quantity, plan.currency)} {interval(plan)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {discount && (
        <dl className="m-0 grid gap-0.5">
          <dt className="text-xs text-ink-subtle">Coupon {discount.code}</dt>
          <dd className="m-0 text-ink tabular-nums">
            {discountText(discount)}
            {discount.endsAt && ` until ${formatDay(discount.endsAt, zone)}`}
          </dd>
        </dl>
      )}
      {next.at && (
        <dl className="m-0 grid gap-0.5">
          <dt className="text-xs text-ink-subtle">{next.label}</dt>
          <dd className="m-0 text-ink tabular-nums">{formatDay(next.at, zone)}</dd>
        </dl>
      )}
      {plannedChange && (
        <dl className="m-0 grid gap-0.5">
          <dt className="text-xs text-ink-subtle">Changes on {formatDay(plannedChange.at, zone)} to</dt>
          <dd className="m-0 text-ink [overflow-wrap:anywhere]">
            {plannedChange.planName}, paid {plannedChange.interval === "YEAR" ? "by the year" : "by the month"}
          </dd>
        </dl>
      )}
      {state === "LOCKED" && (
        <p className="m-0 text-ink-muted">
          {hasPaymentAccount
            ? "If a payment failed, update the payment method under Manage payment. If the subscription ended, choose a plan."
            : "Choose a plan to make changes again. Everything is as you left it."}
        </p>
      )}
      {state === "PAUSED" && <p className="m-0 text-ink-muted">The subscription is paused. Nothing is charged, and everything is as you left it. To go on, contact Folio.</p>}
      {state === "CANCELING" && hasPaymentAccount && <p className="m-0 text-ink-muted">The subscription was canceled. Until it ends, you can keep it under Manage payment.</p>}
      {canManage ? (
        <>
          <div className="flex flex-wrap gap-2">
            {canChoose && (
              <Button variant="primary" disabled={waiting || portal.leaving} onClick={() => setChoosing(true)}>
                Choose a plan
              </Button>
            )}
            {hasPaymentAccount && (
              <Button variant={canChoose ? "secondary" : "primary"} pending={portal.leaving} pendingLabel="Opening…" onClick={() => portal.mutate()}>
                <ExternalLink aria-hidden="true" />
                Manage payment
              </Button>
            )}
          </div>
          {!canChoose && state !== "PAUSED" && (
            <p className="m-0 text-meta text-ink-subtle">
              {addons.length > 0
                ? "Change the card, or cancel, on the payment provider's page. To change the plan, seats or add-ons, contact Folio."
                : "Change the plan, seats or card, or cancel, on the payment provider's page."}
            </p>
          )}
          {portal.error && <ErrorState message={failureMessage(portal.error)} requestId={failureReference(portal.error)} />}
        </>
      ) : (
        <p className="m-0 text-meta text-ink-subtle">Only an Owner can change billing. Admins can view it.</p>
      )}
      {choosing && <PlanDialog billing={billing} onClose={() => setChoosing(false)} />}
    </Panel>
  );
}

function Meter({ id, label, used, limit }: { id: string; label: string; used: number; limit: number }) {
  const full = used >= limit;
  const endless = limit === UNLIMITED;
  const text = endless ? `${count(used)}, unlimited` : `${count(used)} of ${count(limit)}`;
  return (
    <div className="grid gap-1.5">
      <div className="flex justify-between gap-3">
        <span id={id} className="text-ink">
          {label}
        </span>
        <span className={full ? "font-medium text-warning tabular-nums" : "text-ink-muted tabular-nums"}>
          {text}
        </span>
      </div>
      {!endless && (
        <div
          role="progressbar"
          aria-labelledby={id}
          aria-valuemin={0}
          aria-valuemax={Math.max(limit, used, 1)}
          aria-valuenow={used}
          aria-valuetext={text}
          className="h-1.5 overflow-hidden rounded-full bg-surface-muted"
        >
          <div className={`h-full rounded-full ${full ? "bg-warning" : "bg-action"}`} style={{ width: `${full ? 100 : (used / limit) * 100}%` }} />
        </div>
      )}
    </div>
  );
}

function UsagePanel({ billing, zone }: { billing: Billing; zone: string }) {
  const included = includedIn(billing.plan);
  const now = new Date();
  // Meters count calendar months in UTC (BR-BIL-006).
  const resets = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString();
  return (
    <Panel id="billing-usage" title="Usage">
      <Meter id="billing-seats-used" label="Seats" used={billing.seats.used} limit={billing.seats.limit} />
      {billing.meters.map((meter) => (
        <Meter key={meter.key} id={`billing-${meter.key}`} label={meterLabel[meter.key]} used={meter.used} limit={meter.limit} />
      ))}
      {billing.meters.length > 0 && <p className="m-0 text-meta text-ink-subtle">Monthly amounts start again on {formatDay(resets, zone)}.</p>}
      {included.length > 0 && (
        <div className="grid gap-2 border-t border-border-subtle pt-4">
          <span className="text-xs text-ink-subtle">Included in {billing.plan.name}{billing.addons.length > 0 && " with add-ons"}</span>
          <dl className="m-0 grid gap-2">
            {included.map(({ label, value }) => (
              <div key={label} className="flex justify-between gap-3">
                <dt className="text-ink-muted">{label}</dt>
                <dd className="m-0 text-ink tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
      <p className="m-0 text-meta text-ink-subtle">At a limit you can't add more. What you already have keeps working.</p>
    </Panel>
  );
}
