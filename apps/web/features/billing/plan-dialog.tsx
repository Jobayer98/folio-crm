"use client";
import { createCheckoutInput } from "@folio/contracts/billing";
import { ExternalLink } from "lucide-react";
import { useState } from "react";
import { ErrorState } from "../../components/shared/error-state";
import { FormField } from "../../components/shared/form-field";
import { LoadingStatus } from "../../components/shared/loading-status";
import { RadioGroupField } from "../../components/shared/radio-group-field";
import { times } from "../../components/shared/skeletons";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "../../components/ui/dialog";
import { Skeleton } from "../../components/ui/skeleton";
import { ApiFailure, failureMessage, failureReference, failureScope, useWorkspaceId } from "../tenancy/public";
import { billingApi, type Billing, type BillingPlan } from "./api";
import { count, formatMinor, gain, includedIn, interval, seatPrice } from "./labels";
import { LostModules } from "./lost-modules";
import { usePlans, useProviderPage } from "./queries";

/** The same plan is on offer twice when it is sold by the month and by the year. */
const offerOf = (plan: BillingPlan) => `${plan.code}:${plan.interval}`;
const seatsIn = (plan: BillingPlan) => plan.entitlements.seats ?? 1;

/** Which plan and how many seats. The payment itself happens on the provider's page. */
export function PlanDialog({ billing, onClose }: { billing: Billing; onClose: () => void }) {
  const plans = usePlans(useWorkspaceId());
  const offered = plans.data?.filter((plan) => plan.available);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent title="Choose a plan" description="You pay on the payment provider's secure page. Nothing changes until the payment is confirmed.">
        {failureScope(plans) === "load" ? (
          <ErrorState message={failureMessage(plans.error)} requestId={failureReference(plans.error)} onRetry={() => void plans.refetch()} />
        ) : !offered ? (
          <div aria-busy="true" className="grid gap-2">
            <LoadingStatus label="Loading plans" />
            {times(3).map((row) => (
              <Skeleton key={row} className="h-20 rounded-control" />
            ))}
          </div>
        ) : offered.length > 0 ? (
          <PlanForm plans={offered} billing={billing} />
        ) : (
          <>
            <p className="m-0 text-sm text-ink">No plan can be bought on this server yet. Contact the people who run it.</p>
            <DialogFooter>
              <DialogClose asChild>
                <Button>Close</Button>
              </DialogClose>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function PlanForm({ plans, billing }: { plans: readonly BillingPlan[]; billing: Billing }) {
  const workspaceId = useWorkspaceId();
  const [offer, setOffer] = useState(() => {
    const same = plans.filter(({ code }) => code === billing.plan.code);
    const start = same.find((plan) => plan.interval === billing.plan.interval) ?? same[0] ?? plans[0];
    return start ? offerOf(start) : "";
  });
  const [seats, setSeats] = useState(String(Math.max(1, billing.seats.used)));
  const [picked, setPicked] = useState<readonly string[]>([]);
  const [coupon, setCoupon] = useState("");
  const [checked, setChecked] = useState(false);
  const pay = useProviderPage((body: Parameters<typeof billingApi.checkout>[1]) => billingApi.checkout(workspaceId, body));
  const plan = plans.find((each) => offerOf(each) === offer);
  const most = plan ? seatsIn(plan) : 1;
  const wantedSeats = seats.trim() === "" ? undefined : Number(seats);
  // Another plan has other add-ons; what it doesn't have is not bought.
  const addons = plan?.addons.filter(({ id }) => picked.includes(id)) ?? [];
  const lost = plan ? billing.plan.modules.filter(({ key }) => !plan.modules.some((each) => each.key === key)) : [];
  const parsed = createCheckoutInput.safeParse({
    planCode: plan?.code,
    interval: plan?.interval,
    seats: wantedSeats,
    ...(addons.length > 0 && { addonIds: addons.map(({ id }) => id) }),
    ...(coupon.trim() !== "" && { couponCode: coupon }),
  });
  const issue = (field: string) => (parsed.success ? undefined : parsed.error.issues.find(({ path }) => path[0] === field)?.message);
  const seatsProblem = issue("seats") ?? (wantedSeats !== undefined && wantedSeats > most ? `This plan has at most ${count(most)} seats.` : undefined);
  const couponProblem = issue("couponCode");
  const refused = pay.error instanceof ApiFailure ? pay.error.details : {};
  const clear = () => {
    setChecked(false);
    pay.reset();
  };

  return (
    <form
      noValidate
      className="grid gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        setChecked(true);
        if (seatsProblem || couponProblem) document.getElementById(seatsProblem ? "billing-seats" : "billing-coupon")?.focus();
        else if (parsed.success) pay.mutate(parsed.data);
      }}
    >
      <RadioGroupField
        name="billing-plan"
        legend="Plan"
        required
        value={offer}
        disabled={pay.leaving}
        onChange={(next) => {
          setOffer(next);
          clear();
        }}
        options={plans.map((each) => ({ value: offerOf(each), label: each.name, description: `${seatPrice(each)}, up to ${count(seatsIn(each))} seats. ${each.description}` }))}
        hint={plans.some((each) => each.sample) ? "These are sample plans. Their limits aren't final yet, and no real card is charged." : undefined}
      />
      {plan && lost.length > 0 && (
        <LostModules key={offer} workspaceId={workspaceId} planName={plan.name} modules={lost} title="This plan has fewer parts than you have now" before="before you pay" />
      )}
      <FormField
        id="billing-seats"
        label="Seats"
        required
        inputMode="numeric"
        autoComplete="off"
        maxLength={6}
        value={seats}
        disabled={pay.leaving}
        onChange={(event) => {
          setSeats(event.target.value);
          clear();
        }}
        hint={`One for each active member. You have ${count(billing.seats.used)} now.`}
        error={(checked ? seatsProblem : undefined) ?? refused.seats}
      />
      {plan && plan.addons.length > 0 && (
        <fieldset className="m-0 grid min-w-0 gap-2 border-0 p-0" disabled={pay.leaving} aria-describedby={addons.length > 0 ? "billing-addons-hint" : undefined}>
          <legend className="mb-2 p-0 text-meta font-medium text-ink">Add-ons</legend>
          {plan.addons.map((addon) => (
            <label
              key={addon.id}
              htmlFor={`billing-addon-${addon.id}`}
              className="flex min-w-0 cursor-pointer items-start gap-2.5 rounded-control border border-border bg-surface px-3 py-2.5 text-sm hover:border-ink-muted has-data-[state=checked]:border-action has-data-[state=checked]:bg-action-tint"
            >
              <Checkbox
                id={`billing-addon-${addon.id}`}
                className="mt-0.5"
                checked={picked.includes(addon.id)}
                onCheckedChange={(on) => {
                  setPicked((before) => (on === true ? [...before, addon.id] : before.filter((id) => id !== addon.id)));
                  clear();
                }}
              />
              <span className="grid min-w-0 gap-0.5">
                <span className="font-medium text-ink [overflow-wrap:anywhere]">{addon.name}</span>
                <span className="text-xs text-ink-muted">
                  {gain(addon)}, {formatMinor(addon.priceMinor, plan.currency)} {interval(plan)}
                </span>
              </span>
            </label>
          ))}
          {addons.length > 0 && (
            <span id="billing-addons-hint" className="text-meta text-ink-subtle">
              A subscription with add-ons can be canceled online. To change its plan, seats or add-ons later, contact Folio.
            </span>
          )}
        </fieldset>
      )}
      <FormField
        id="billing-coupon"
        label="Coupon code"
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        maxLength={100}
        value={coupon}
        disabled={pay.leaving}
        onChange={(event) => {
          setCoupon(event.target.value);
          clear();
        }}
        hint="Optional. A coupon can be used once."
        error={(checked ? couponProblem : undefined) ?? refused.couponCode}
      />
      {plan && parsed.success && !seatsProblem && (
        <dl aria-label="Cost" className="m-0 grid gap-1.5 border-t border-border-subtle pt-4 text-sm text-ink-muted">
          <div className="flex items-baseline justify-between gap-4">
            <dt>
              {count(parsed.data.seats)} {parsed.data.seats === 1 ? "seat" : "seats"} of {plan.name}
            </dt>
            <dd className="m-0 shrink-0 tabular-nums">{formatMinor(plan.priceMinor * parsed.data.seats, plan.currency)}</dd>
          </div>
          {addons.map((addon) => (
            <div key={addon.id} className="flex items-baseline justify-between gap-4">
              <dt className="min-w-0 [overflow-wrap:anywhere]">{addon.name}</dt>
              <dd className="m-0 shrink-0 tabular-nums">{formatMinor(addon.priceMinor, plan.currency)}</dd>
            </div>
          ))}
          <div className="flex items-baseline justify-between gap-4 text-ink">
            <dt className="font-medium">{parsed.data.couponCode ? "Total before the coupon" : "Total"}</dt>
            <dd className="m-0 shrink-0">
              <span className="text-base font-semibold tabular-nums">
                {formatMinor(addons.reduce((sum, { priceMinor }) => sum + priceMinor, plan.priceMinor * parsed.data.seats), plan.currency)}
              </span>{" "}
              <span className="text-ink-muted">{interval(plan)}</span>
            </dd>
          </div>
        </dl>
      )}
      {plan && includedIn(plan).length > 0 && (
        <dl className="m-0 grid gap-x-6 gap-y-1.5 text-meta md:grid-cols-2">
          {includedIn(plan).map(({ label, value }) => (
            <div key={label} className="flex justify-between gap-3">
              <dt className="text-ink-muted">{label}</dt>
              <dd className="m-0 text-ink tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {pay.error && !refused.seats && !refused.couponCode && <ErrorState message={failureMessage(pay.error)} requestId={failureReference(pay.error)} />}
      <DialogFooter>
        <DialogClose asChild>
          <Button disabled={pay.leaving}>Cancel</Button>
        </DialogClose>
        <Button type="submit" variant="primary" pending={pay.leaving} pendingLabel="Opening payment…">
          <ExternalLink aria-hidden="true" />
          Continue to payment
        </Button>
      </DialogFooter>
    </form>
  );
}
