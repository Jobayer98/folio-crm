"use client";
import { type OperatorCouponFields, operatorCouponCreate } from "@folio/contracts/operator-console";
import { useQueryClient } from "@tanstack/react-query";
import { CircleAlert, Lock, Package, WandSparkles } from "lucide-react";
import { useParams, useRouter } from "next/navigation";
import { type FormEvent, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { SelectField, TextField } from "../../components/fields";
import { useLeaveGuard } from "../../components/leave-guard";
import { useToast } from "../../components/overlays";
import { Button, Callout, ErrorState, FailureCallout, Icon, LinkButton, NotFoundState, PageHeader, Panel, State } from "../../components/ui";
import { readAmount, symbolOf, typedAmount } from "../../lib/amount";
import { ApiFailure, type Schema, api, isMissing } from "../../lib/api";
import { number, plural } from "../../lib/format";
import { Page, PageSkeleton, useSession } from "../shell/public";
import { type Coupon, isLocked, useCoupon, useRefresh, useSummary } from "./data";

type Offer = Schema["OperatorCouponCounts"];
const parent = { label: "Coupons & Discounts", href: "/coupons" };

export function NewCouponPage() {
  const { can } = useSession();
  const summary = useSummary(can("coupons.manage"));
  const offer = summary.data?.data;
  return (
    <Page title="Create coupon" permission="coupons.manage" parent={parent}>
      {offer && offer.plans.length > 0 ? (
        <CouponEditor offer={offer} />
      ) : offer ? (
        <div className="panel">
          <State icon={Package} title="No plan is on sale" action={<LinkButton href="/coupons">Back to coupons</LinkButton>}>
            A coupon is for plans that can be bought. Publish one first.
          </State>
        </div>
      ) : summary.isError ? (
        <div className="panel">
          <ErrorState error={summary.error} onRetry={() => summary.refetch()} retrying={summary.isFetching} />
        </div>
      ) : (
        <PageSkeleton />
      )}
    </Page>
  );
}

export function EditCouponPage() {
  const { couponId } = useParams<{ couponId: string }>();
  const { can } = useSession();
  const allowed = can("coupons.manage");
  const query = useCoupon(couponId, allowed);
  const summary = useSummary(allowed);
  const [round, setRound] = useState(0);
  const coupon = query.data;
  const offer = summary.data?.data;
  const failed = [query, summary].find(({ isError }) => isError);
  return (
    <Page title={coupon ? `Edit ${coupon.code}` : "Edit coupon"} permission="coupons.manage" parent={coupon ? { label: coupon.code, href: `/coupons/${coupon.id}` } : parent}>
      {coupon && offer ? (
        <CouponEditor
          key={round}
          coupon={coupon}
          offer={offer}
          onReload={async () => {
            const { isSuccess } = await query.refetch();
            if (isSuccess) setRound((count) => count + 1);
          }}
        />
      ) : failed ? (
        <div className="panel">
          {query.isError && isMissing(query.error) ? (
            <NotFoundState what="Coupon" back="/coupons" backLabel="Back to coupons" />
          ) : (
            <ErrorState error={failed.error} onRetry={() => Promise.all([query.refetch(), summary.refetch()])} retrying={query.isFetching || summary.isFetching} />
          )}
        </div>
      ) : (
        <PageSkeleton />
      )}
    </Page>
  );
}

/** What stands in the form, as typed. */
interface Fields {
  code: string;
  name: string;
  kind: Coupon["kind"];
  percent: string;
  amount: string;
  duration: Coupon["duration"];
  months: string;
  validFrom: string;
  validUntil: string;
  maxUses: string;
  planCodes: readonly string[];
}
type Problems = Readonly<Record<string, string>>;

const today = () => new Date().toISOString().slice(0, 10);
const typed = (value: number | null | undefined) => (value === null || value === undefined ? "" : String(value));
const fieldsOf = (coupon: Coupon | undefined, currency: string): Fields => ({
  code: coupon?.code ?? "",
  name: coupon?.name ?? "",
  kind: coupon?.kind ?? "PERCENT",
  percent: typed(coupon?.percent),
  amount: typedAmount(coupon?.amountMinor, currency),
  duration: coupon?.duration ?? "ONCE",
  months: typed(coupon?.months ?? 3),
  validFrom: coupon?.validFrom ?? today(),
  validUntil: coupon?.validUntil ?? "",
  maxUses: typed(coupon?.maxUses),
  planCodes: coupon?.plans.map(({ code }) => code) ?? [],
});

/** Reads the form. What is not a number or a date is a problem here; every other rule is the contract's. */
function read(fields: Fields, currency: string): { values?: OperatorCouponFields; problems: Problems } {
  const problems: Record<string, string> = {};
  const whole = (name: string, text: string) => {
    if (text.trim() === "") return null;
    if (/^\d{1,9}$/.test(text.trim())) return Number(text);
    problems[name] = "Enter a whole number.";
    return null;
  };
  const amount = fields.kind === "AMOUNT" ? readAmount(fields.amount, currency) : { minor: null };
  if ("problem" in amount) problems.amountMinor = amount.problem;
  if (!fields.validFrom) problems.validFrom = "Choose the first day.";
  if (!fields.validUntil) problems.validUntil = "Choose the last day.";
  const checked = operatorCouponCreate.safeParse({
    code: fields.code,
    name: fields.name,
    kind: fields.kind,
    percent: fields.kind === "PERCENT" ? whole("percent", fields.percent) : null,
    amountMinor: "minor" in amount ? amount.minor : null,
    duration: fields.duration,
    months: fields.duration === "MONTHS" ? whole("months", fields.months) : null,
    validFrom: fields.validFrom,
    validUntil: fields.validUntil,
    maxUses: whole("maxUses", fields.maxUses),
    planCodes: fields.planCodes,
  });
  if (!checked.success) for (const { path, message } of checked.error.issues) problems[String(path[0])] ??= message;
  return { ...(checked.success && Object.keys(problems).length === 0 && { values: checked.data }), problems };
}

/** Without letters and digits that look alike, because people type codes from paper. */
const letters = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const suggestion = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (byte) => letters[byte % letters.length]).join("");

const kinds = [
  { value: "PERCENT", label: "Percentage", text: "A share of each invoice" },
  { value: "AMOUNT", label: "Fixed amount", text: "The same amount off each invoice" },
] as const;

/** Starts from the coupon as first read, so that a later change by someone else is a conflict and not overwritten. */
function CouponEditor({ coupon, offer, onReload }: { coupon?: Coupon; offer: Offer; onReload?: () => Promise<void> }) {
  const router = useRouter();
  const toast = useToast();
  const client = useQueryClient();
  const refresh = useRefresh();
  const form = useRef<HTMLFormElement>(null);
  const [first] = useState(coupon);
  const currency = first?.currency ?? offer.currency ?? "USD";
  const [saved, setSaved] = useState(() => fieldsOf(first, currency));
  const [fields, setFields] = useState(saved);
  const [errors, setErrors] = useState<Problems>({});
  const [failed, setFailed] = useState<unknown>();
  const [pending, setPending] = useState<"save" | "reload">();
  const { values, problems } = useMemo(() => read(fields, currency), [fields, currency]);
  const guard = useLeaveGuard(JSON.stringify(fields) !== JSON.stringify(saved));
  const locked = first !== undefined && isLocked(first);
  // A plan that is no longer sold stays with a coupon that has it.
  const plans = [...offer.plans, ...(first?.plans ?? []).filter(({ code }) => !offer.plans.some((plan) => plan.code === code))];

  function set(change: Partial<Fields>, ...solved: string[]) {
    setFields((before) => ({ ...before, ...change }));
    if (solved.some((field) => errors[field])) setErrors((before) => Object.fromEntries(Object.entries(before).filter(([field]) => !solved.includes(field))));
  }
  /** Shows what is wrong and goes to the first of it. */
  function point(wrong: Problems) {
    flushSync(() => setErrors(wrong));
    form.current?.querySelector<HTMLElement>('[aria-invalid="true"]:enabled')?.focus();
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setFailed(undefined);
    if (!values) return point(problems);
    setPending("save");
    try {
      const { data } = first
        ? await api<Schema["OperatorCouponResponse"]>("PUT", `coupons/${first.id}`, { body: { ...values, version: first.version } })
        : await api<Schema["OperatorCouponResponse"]>("POST", "coupons", { body: values });
      client.setQueryData(["coupon", data.id], { data });
      void refresh();
      setSaved(fields);
      toast(`${data.code} ${first ? "saved" : "created"}`);
      router.push(`/coupons/${data.id}`);
    } catch (error) {
      setFailed(error);
      if (error instanceof ApiFailure && Object.keys(error.details).length > 0) point(error.details);
      setPending(undefined);
    }
  }
  const conflict = failed instanceof ApiFailure && failed.code === "VERSION_CONFLICT";

  return (
    <>
      <PageHeader title={first ? `Edit ${first.code}` : "Create coupon"} description="Once a business has used a code, the code and its discount can't change any more." />
      {locked && first && (
        <Callout tone="neutral" icon={Lock}>
          <strong>{first.used > 0 ? `${plural(first.used, "business has", "businesses have")} used this coupon` : "A checkout with this coupon is open"}, so its code and discount are fixed.</strong> Name, dates, limit and plans can still change.
        </Callout>
      )}
      {conflict ? (
        <Callout
          tone="danger"
          action={
            <Button
              small
              pending={pending === "reload"}
              onClick={async () => {
                setPending("reload");
                await onReload?.();
                setPending(undefined);
              }}
            >
              Load the latest
            </Button>
          }
        >
          <strong>Someone else changed this coupon meanwhile.</strong> Nothing was saved. Loading the latest replaces what you typed here.
        </Callout>
      ) : (
        failed !== undefined && <FailureCallout error={failed} />
      )}
      <form method="post" noValidate ref={form} onSubmit={submit} className="form-page narrow">
        <Panel title="Discount">
          <div className="stack">
            <div className="form-grid">
              <div className="stack-sm">
                <TextField label="Code" name="code" inputClass="mono" required autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={20} disabled={locked} hint="4 to 20 capital letters and digits." value={fields.code} error={errors.code} onChange={({ target }) => set({ code: target.value.toUpperCase().replace(/\s/g, "") }, "code")} />
                {!locked && (
                  <div>
                    <Button small icon={WandSparkles} onClick={() => set({ code: suggestion() }, "code")}>
                      Suggest a code
                    </Button>
                  </div>
                )}
              </div>
              <TextField label="Internal name" name="name" required autoComplete="off" maxLength={60} hint="Customers don't see it." value={fields.name} error={errors.name} onChange={({ target }) => set({ name: target.value }, "name")} />
            </div>
            <fieldset disabled={locked}>
              <legend>
                Type
                <span className="req" aria-hidden="true">
                  *
                </span>
              </legend>
              <div className="module-grid">
                {kinds.map(({ value, label, text }) => (
                  <label key={value} className="module-pick check">
                    <input type="radio" name="kind" value={value} checked={fields.kind === value} onChange={() => set({ kind: value }, "kind", "percent", "amountMinor")} />
                    <span className="grow">
                      {label}
                      <span className="sub">{text}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="form-grid">
              {fields.kind === "PERCENT" ? (
                <TextField label="Percent off" name="percent" required inputMode="numeric" autoComplete="off" after="%" disabled={locked} hint="1 to 100. 100 makes the invoice free." value={fields.percent} error={errors.percent} onChange={({ target }) => set({ percent: target.value }, "percent")} />
              ) : (
                <TextField label="Amount off" name="amountMinor" required inputMode="decimal" autoComplete="off" before={symbolOf(currency)} disabled={locked} hint="Never more than the invoice itself." value={fields.amount} error={errors.amountMinor} onChange={({ target }) => set({ amount: target.value }, "amountMinor")} />
              )}
              <SelectField label="Applies to" name="duration" required disabled={locked} value={fields.duration} error={errors.duration} onChange={({ target }) => set({ duration: target.value as Fields["duration"] }, "duration", "months")}>
                <option value="ONCE">First invoice only</option>
                <option value="MONTHS">Invoices of a number of months</option>
                <option value="FOREVER">Every invoice</option>
              </SelectField>
              {fields.duration === "MONTHS" && (
                <TextField label="Months" name="months" required inputMode="numeric" autoComplete="off" disabled={locked} hint="1 to 36. Paid by the year, only an invoice within these months is lower." value={fields.months} error={errors.months} onChange={({ target }) => set({ months: target.value }, "months")} />
              )}
            </div>
          </div>
        </Panel>
        <Panel
          title="Validity and limits"
          footer={
            <>
              <LinkButton href={first ? `/coupons/${first.id}` : "/coupons"}>Cancel</LinkButton>
              <Button type="submit" variant="primary" pending={pending === "save"} pendingLabel="Saving…">
                {first ? "Save changes" : "Create coupon"}
              </Button>
            </>
          }
        >
          <div className="stack">
            <div className="form-grid">
              <TextField label="Valid from" name="validFrom" type="date" required value={fields.validFrom} error={errors.validFrom} onChange={({ target }) => set({ validFrom: target.value }, "validFrom", "validUntil")} />
              <TextField label="Valid until" name="validUntil" type="date" required hint="The last day, in UTC." min={fields.validFrom || undefined} value={fields.validUntil} error={errors.validUntil} onChange={({ target }) => set({ validUntil: target.value }, "validUntil")} />
              <TextField label="Limit of uses" name="maxUses" inputMode="numeric" autoComplete="off" hint={`Empty: no limit. Each business can use it once.${first && first.used > 0 ? ` Used ${number(first.used)} so far.` : ""}`} value={fields.maxUses} error={errors.maxUses} onChange={({ target }) => set({ maxUses: target.value }, "maxUses")} />
            </div>
            <fieldset aria-describedby={errors.planCodes ? "plans-error" : undefined}>
              <legend>
                Plans
                <span className="req" aria-hidden="true">
                  *
                </span>
              </legend>
              <div className="module-grid">
                {plans.map(({ code, name }) => (
                  <label key={code} className="module-pick check">
                    <input type="checkbox" name="planCodes" value={code} aria-invalid={errors.planCodes ? true : undefined} checked={fields.planCodes.includes(code)} onChange={({ target }) => set({ planCodes: plans.flatMap(({ code: each }) => ((each === code ? target.checked : fields.planCodes.includes(each)) ? [each] : [])) }, "planCodes")} />
                    <span className="grow">{name}</span>
                  </label>
                ))}
              </div>
              {errors.planCodes && (
                <span className="error-text" id="plans-error">
                  <Icon of={CircleAlert} />
                  {errors.planCodes}
                </span>
              )}
            </fieldset>
          </div>
        </Panel>
      </form>
      {guard}
    </>
  );
}
