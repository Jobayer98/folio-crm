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
import { Dialog, DialogClose, DialogContent, DialogFooter } from "../../components/ui/dialog";
import { Skeleton } from "../../components/ui/skeleton";
import { ApiFailure, failureMessage, failureReference, failureScope, useWorkspaceId } from "../tenancy/public";
import { billingApi, type Billing, type BillingPlan } from "./api";
import { count, formatMinor, includedIn, interval, seatPrice } from "./labels";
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
  const [error, setError] = useState<string | undefined>();
  const pay = useProviderPage((body: Parameters<typeof billingApi.checkout>[1]) => billingApi.checkout(workspaceId, body));
  const plan = plans.find((each) => offerOf(each) === offer);
  const most = plan ? seatsIn(plan) : 1;
  const parsed = createCheckoutInput.safeParse({ planCode: plan?.code, interval: plan?.interval, seats: seats.trim() === "" ? undefined : Number(seats) });
  const problem = !parsed.success
    ? (parsed.error.issues.find((issue) => issue.path[0] === "seats")?.message ?? "Choose a plan.")
    : parsed.data.seats > most
      ? `This plan has at most ${count(most)} seats.`
      : undefined;
  const serverProblem = pay.error instanceof ApiFailure ? pay.error.details.seats : undefined;
  const clear = () => {
    setError(undefined);
    pay.reset();
  };

  return (
    <form
      noValidate
      className="grid gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        setError(problem);
        if (problem) document.getElementById("billing-seats")?.focus();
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
        hint={plans.some((each) => each.sample) ? "These are sample plans. Pricing isn't decided yet, and no real card is charged." : undefined}
      />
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
        error={error ?? serverProblem}
      />
      {plan && parsed.success && !problem && (
        <p className="m-0 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-t border-border-subtle pt-4 text-sm text-ink-muted">
          <span>
            {count(parsed.data.seats)} {parsed.data.seats === 1 ? "seat" : "seats"} of {plan.name}
          </span>
          <span>
            <span className="text-base font-semibold text-ink tabular-nums">{formatMinor(plan.priceMinor * parsed.data.seats, plan.currency)}</span>{" "}
            {interval(plan)}
          </span>
        </p>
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
      {pay.error && !serverProblem && <ErrorState message={failureMessage(pay.error)} requestId={failureReference(pay.error)} />}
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
