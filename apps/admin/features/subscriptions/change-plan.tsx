"use client";
import { useQuery } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Blocks, CalendarClock, CreditCard, Puzzle } from "lucide-react";
import { type FormEvent, useRef, useState } from "react";
import { SelectField, TextArea } from "../../components/fields";
import { Dialog } from "../../components/overlays";
import { usageLabels, usageText } from "../../components/plan-usage";
import { Badge, Button, Callout, ErrorState, FailureCallout, Loading, Skeleton } from "../../components/ui";
import { ApiFailure, type Schema, api } from "../../lib/api";
import { date, money, plural, sentence } from "../../lib/format";
import { useCatalogue } from "../plans/public";
import { useSession } from "../shell/public";
import { useCommand, useOutcome } from "./command";
import { type Subscription, billedText, periodOf, planText, useSummary } from "./data";

type Offer = Schema["OperatorSubscriptionOffer"];
type Change = Schema["OperatorSubscriptionChange"];
type Interval = Subscription["interval"];
const intervals = [
  ["MONTH", "Monthly"],
  ["YEAR", "Yearly"],
] as const;
const priceOf = (offer: Offer, interval: Interval) => (interval === "YEAR" ? offer.yearlyMinor : offer.monthlyMinor);

/** Another plan or interval, or a new subscription for one that has ended. It shows what Stripe will do before it is sent. */
export function ChangePlanDialog({ subscription, close }: { subscription: Subscription; close: () => void }) {
  const summary = useSummary();
  const { businessName, status, interval } = subscription;
  const starts = status === "CANCELED" || status === "EXPIRED";
  // A subscription at Stripe keeps its currency.
  const free = starts || status === "TRIALING";
  const offers = summary.data?.offers.filter(({ currency }) => free || currency === subscription.currency);
  return (
    <Dialog
      open
      onOpenChange={close}
      size="lg"
      title={starts ? "Start a new subscription" : "Change plan"}
      description={`${businessName} ${starts ? "was" : "is"} on ${planText(subscription)}, billed ${billedText(interval)}.`}
    >
      {offers ? (
        <ChangeForm subscription={subscription} offers={offers} starts={starts} close={close} />
      ) : (
        <div className="modal-body">
          {summary.isError ? (
            <ErrorState error={summary.error} onRetry={() => summary.refetch()} retrying={summary.isFetching} />
          ) : (
            <Loading label="Loading the plans">
              <Skeleton height={36} />
              <Skeleton height={56} />
              <Skeleton height={96} />
            </Loading>
          )}
        </div>
      )}
    </Dialog>
  );
}

function ChangeForm({ subscription, offers, starts, close }: { subscription: Subscription; offers: readonly Offer[]; starts: boolean; close: () => void }) {
  const send = useCommand(subscription);
  const tell = useOutcome();
  const { businessId, businessName, planCode, planVersion } = subscription;
  const [code, setCode] = useState(() => (offers.find((offer) => offer.code === planCode) ?? offers[0])?.code ?? "");
  const [wanted, setWanted] = useState<Interval>(subscription.interval);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failed, setFailed] = useState<unknown>();
  const [pending, setPending] = useState(false);
  const form = useRef<HTMLFormElement>(null);

  const offer = offers.find((each) => each.code === code);
  const sold = intervals.filter(([value]) => offer && priceOf(offer, value) !== null).map(([value]) => value);
  const interval = sold.includes(wanted) ? wanted : (sold[0] ?? wanted);
  const same = !starts && offer?.code === planCode && offer.version === planVersion && interval === subscription.interval;
  const query = useQuery({
    queryKey: ["plan-preview", businessId, code, interval],
    queryFn: ({ signal }) => api<Schema["OperatorSubscriptionChangeResponse"]>("POST", `subscriptions/${businessId}/plan-preview`, { body: { planCode: code, interval }, signal }),
    select: ({ data }) => data,
    enabled: Boolean(offer) && !same,
    // What is left of the period gets less by the minute.
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
  const preview = same ? undefined : query.data;
  const ready = preview?.payable && !query.isFetching;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !ready) return;
    const reason = String(new FormData(event.currentTarget).get("reason") ?? "").trim();
    setFailed(undefined);
    setErrors(reason.length < 10 ? { reason: "Write at least 10 characters." } : {});
    if (reason.length < 10) return form.current?.querySelector<HTMLElement>('[name="reason"]')?.focus();
    setPending(true);
    try {
      const { version, prorationAt, timing, at, planName } = preview;
      const after = await send("plan", { planCode: code, interval, version, prorationAt, reason });
      close();
      if (timing === "RENEWAL") tell(after, "Change planned", `${businessName} moves to ${planName}${at ? ` on ${date(at)}` : " at the renewal"}.`);
      else tell(after, timing === "START" ? "Subscription started" : "Plan changed", `${businessName} is on ${planName}.`);
    } catch (error) {
      if (error instanceof ApiFailure && error.code === "INVALID_INPUT") setErrors({ ...error.details });
      setFailed(error);
      // What was shown may no longer be what would happen.
      if (error instanceof ApiFailure && error.status === 409) void query.refetch();
    } finally {
      setPending(false);
    }
  }

  return (
    <form method="post" noValidate ref={form} onSubmit={submit}>
      <div className="modal-body">
        {failed !== undefined && <FailureCallout error={failed} />}
        <SelectField label="Plan" name="planCode" required value={code} error={errors.planCode} onChange={({ target }) => setCode(target.value)}>
          {offers.length === 0 && <option value="">No plan is on sale</option>}
          {offers.map((each) => (
            <option key={each.code} value={each.code}>
              {each.name} v{each.version}
              {each.code === planCode && each.version === planVersion && !starts ? " (current)" : ""}
            </option>
          ))}
        </SelectField>
        <fieldset>
          <legend>
            Billing interval
            <span className="req" aria-hidden="true">
              *
            </span>
          </legend>
          <div className="radio-cards">
            {intervals.map(([value, label]) => {
              const price = offer ? priceOf(offer, value) : null;
              return (
                <label key={value} className="radio-card">
                  <input type="radio" name="interval" value={value} checked={interval === value} disabled={price === null} onChange={() => setWanted(value)} />
                  <span>
                    {label}
                    <span className="sub">{offer && price !== null ? `${money(price, offer.currency)} per seat a ${periodOf(value)}` : "Not sold"}</span>
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>
        <div aria-live="polite">
          {same ? (
            <Callout tone="neutral">This is the current plan. Choose another plan or interval.</Callout>
          ) : preview ? (
            <div aria-busy={query.isFetching}>
              <Preview change={preview} subscription={subscription} />
            </div>
          ) : query.isError ? (
            <FailureCallout error={query.error} />
          ) : (
            offer && (
              <Loading label="Asking Stripe what this does">
                <Skeleton width="55%" height={20} />
                <Skeleton width="80%" height={14} />
              </Loading>
            )
          )}
        </div>
        <TextArea label="Reason" name="reason" required maxLength={500} hint="At least 10 characters. Saved to the audit log." error={errors.reason} />
      </div>
      <footer className="modal-foot">
        <Button onClick={close}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={!ready} pending={pending} pendingLabel="Working…">
          {starts ? "Start subscription" : "Confirm change"}
        </Button>
      </footer>
    </form>
  );
}

/** When it applies, what it costs and what is lost, in this order. */
function Preview({ change, subscription: { status, interval: held } }: { change: Change; subscription: Subscription }) {
  const { can } = useSession();
  const catalogue = useCatalogue(can("plans.view")).data;
  const { timing, at, interval, currency, seats, totalMinor, chargedMinor, prorationMinor, exceeded, modulesLost, addonsKept, addonsLost, replacesPlanned, payable } = change;
  const now = timing !== "RENEWAL";
  const label = timing === "START" ? "New subscription" : status === "TRIALING" ? "Applies now" : now ? "Upgrade" : interval === held ? "Downgrade" : "New interval";
  const amount = (minor: number) => money(minor, currency);
  const module = (key: string) => catalogue?.modules.find((each) => each.key === key)?.name ?? sentence(key);
  const charge =
    timing === "START"
      ? `${amount(chargedMinor)} is charged to the saved payment method when you confirm. A new period starts today.`
      : timing === "RENEWAL"
        ? "Nothing is charged or refunded today."
        : status === "TRIALING"
          ? "Nothing is charged during the trial."
          : status === "PAUSED"
            ? "Nothing is charged until the subscription is resumed."
            : prorationMinor === null
              ? "Stripe adds the difference for the rest of this period to the next invoice."
              : `${amount(prorationMinor)} for the rest of this period is added to the next invoice.`;
  return (
    <div className="stack-sm">
      <div className="row-wrap">
        <Badge tone={now ? "info" : "warning"} icon={timing === "START" ? CreditCard : now ? ArrowUp : interval === held ? ArrowDown : CalendarClock}>
          {label}
        </Badge>
        <span className="small">
          <strong>{amount(totalMinor)}</strong> a {periodOf(interval)} for {plural(seats, "seat")}
          {addonsKept.length > 0 && ` with ${addonsKept.join(", ")}`}, {now ? "from the moment you confirm" : `from the renewal${at ? ` on ${date(at)}` : ""}`}
        </span>
      </div>
      {chargedMinor < totalMinor && timing !== "START" && <p className="small secondary">With the coupon that runs, {amount(chargedMinor)}.</p>}
      <p className="small secondary">{charge}</p>
      {replacesPlanned && <p className="small secondary">It takes the place of the change that is planned already.</p>}
      {!payable && (
        <Callout tone="danger" icon={CreditCard}>
          <strong>No payment method is saved for this business.</strong> Its Owner can choose a plan and pay under Settings, Billing.
        </Callout>
      )}
      {exceeded.length > 0 && (
        <Callout tone="warning">
          <strong>Current use is above the new limits</strong>
          <ul>
            {exceeded.map(({ key, used, limit }) => (
              <li key={key}>
                {usageLabels[key] ?? sentence(key)}: {usageText(key, used)} used, {usageText(key, limit)} allowed
              </li>
            ))}
          </ul>
          Nothing is deleted. Adding more is blocked until the use is below the limit.
        </Callout>
      )}
      {modulesLost.length > 0 && (
        <Callout tone="warning" icon={Blocks}>
          <strong>Not part of the new plan:</strong> {modulesLost.map(module).join(", ")}. The data is kept and hidden.{" "}
          {now ? "It can’t be exported after the change, so let an Owner export it first." : "The Owners get an email and can export it until the renewal."}
        </Callout>
      )}
      {addonsLost.length > 0 && (
        <Callout tone="warning" icon={Puzzle}>
          <strong>Add-ons that end, because the new plan does not have them:</strong> {addonsLost.join(", ")}
        </Callout>
      )}
    </div>
  );
}
