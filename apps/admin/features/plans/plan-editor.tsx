"use client";
import { MAX_ADDONS, UNLIMITED } from "@folio/contracts/billing";
import { type OperatorPlanFields, operatorPlanCreate } from "@folio/contracts/operator-console";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleAlert, CircleCheck, CircleX, Lock, Package, Plus, Rocket, Trash2, TriangleAlert } from "lucide-react";
import { useParams, useRouter } from "next/navigation";
import { type FormEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { SelectField, TextArea, TextField } from "../../components/fields";
import { useLeaveGuard } from "../../components/leave-guard";
import { useToast } from "../../components/overlays";
import { Badge, Button, Callout, ErrorState, FailureCallout, Icon, LinkButton, Loading, NotFoundState, PageHeader, RefreshFailure, Skeleton, State } from "../../components/ui";
import { readAmount, symbolOf, typedAmount } from "../../lib/amount";
import { ApiFailure, type Schema, api, isMissing } from "../../lib/api";
import { date, plural } from "../../lib/format";
import { Page, PageSkeleton, useSession } from "../shell/public";
import { usePlanActions } from "./actions";
import { type Catalogue, type LimitKey, type PlanAddon, type PlanDetail, type PlanIssue, type PlanVersion, VersionBadge, priceText, useCatalogue, usePlan, useRefresh, useVersions } from "./data";

const parent = { label: "Plans & Packages", href: "/plans" };
const GB = 1024 ** 3;

export function NewPlanPage() {
  const { can } = useSession();
  const catalogue = useCatalogue(can("plans.manage"));
  const facts = catalogue.data;
  return (
    <Page title="Create plan" permission="plans.manage" parent={parent}>
      {facts?.currency ? (
        <PlanEditor catalogue={facts} currency={facts.currency} />
      ) : facts ? (
        <div className="panel">
          <State icon={Package} title="Set up the first plans" action={<LinkButton href="/plans">Back to plans</LinkButton>}>
            A new plan takes its currency from the default plan, and there is none yet. Run pnpm billing:plans on the server once.
          </State>
        </div>
      ) : catalogue.isError ? (
        <div className="panel">
          <ErrorState error={catalogue.error} onRetry={() => catalogue.refetch()} retrying={catalogue.isFetching} />
        </div>
      ) : (
        <PageSkeleton />
      )}
    </Page>
  );
}

export function EditPlanPage() {
  const { planCode } = useParams<{ planCode: string }>();
  const { can } = useSession();
  const allowed = can("plans.manage");
  const catalogue = useCatalogue(allowed);
  const query = usePlan(planCode, allowed);
  const [round, setRound] = useState(0);
  const plan = query.data;
  const failed = [query, catalogue].find(({ isError }) => isError);
  const retry = () => Promise.all([query.refetch(), catalogue.refetch()]);
  return (
    <Page title={plan ? `Edit ${plan.name}` : "Edit plan"} permission="plans.manage" parent={plan ? { label: plan.name, href: `/plans/${plan.code}` } : parent}>
      {plan?.status === "ARCHIVED" ? (
        <div className="panel">
          <State icon={Lock} title="This plan is archived" action={<LinkButton href={`/plans/${plan.code}`}>Back to {plan.name}</LinkButton>}>
            An archived plan can't change any more.
          </State>
        </div>
      ) : plan && catalogue.data ? (
        <PlanEditor
          key={round}
          plan={plan}
          catalogue={catalogue.data}
          currency={plan.currency}
          onReload={async () => {
            const { isSuccess } = await query.refetch();
            if (isSuccess) setRound((count) => count + 1);
          }}
        />
      ) : failed ? (
        <div className="panel">
          {query.isError && isMissing(query.error) ? (
            <NotFoundState what="Plan" back="/plans" backLabel="Back to plans" />
          ) : (
            <ErrorState error={failed.error} onRetry={retry} retrying={query.isFetching || catalogue.isFetching} />
          )}
        </div>
      ) : (
        <PageSkeleton />
      )}
    </Page>
  );
}

interface AddonFields {
  /** Tells the rows apart while they are written; it is not sent. */
  id: number;
  name: string;
  entitlement: PlanAddon["entitlement"];
  amount: string;
  monthly: string;
  yearly: string;
}
/** What stands in the form, as typed. */
interface Fields {
  name: string;
  description: string;
  note: string;
  monthly: string;
  yearly: string;
  trialDays: string;
  modules: readonly string[];
  limits: Partial<Record<LimitKey, string>>;
  unlimited: readonly LimitKey[];
  addons: readonly AddonFields[];
}
type Problems = Readonly<Record<string, string>>;

function fieldsOf(version: PlanVersion | undefined, catalogue: Catalogue, currency: string): Fields {
  const value = (key: LimitKey) => version?.entitlements[key] ?? 0;
  return {
    name: version?.name ?? "",
    description: version?.description ?? "",
    // Why the version before changed says nothing about the next one.
    note: version?.state === "DRAFT" ? version.note : "",
    monthly: typedAmount(version?.monthlyMinor, currency),
    yearly: typedAmount(version?.yearlyMinor, currency),
    trialDays: String(version?.trialDays ?? catalogue.trialDays),
    modules: catalogue.modules.flatMap(({ key }) => (version?.modules.includes(key) ? [key] : [])),
    limits: Object.fromEntries(catalogue.entitlements.map(({ key }) => [key, value(key) === UNLIMITED ? "0" : String(key === "storage_bytes" ? value(key) / GB : value(key))])),
    unlimited: catalogue.entitlements.flatMap(({ key }) => (value(key) === UNLIMITED ? [key] : [])),
    addons: (version?.addons ?? []).map(({ name, entitlement, amount, monthlyMinor, yearlyMinor }, id) => ({
      id, name, entitlement, amount: String(entitlement === "storage_bytes" ? amount / GB : amount), monthly: typedAmount(monthlyMinor, currency), yearly: typedAmount(yearlyMinor, currency),
    })),
  };
}

/** Reads the form. What is not a number is a problem here; every other rule is the contract's. */
function read(fields: Fields, currency: string): { values?: OperatorPlanFields; contents?: Omit<OperatorPlanFields, "name" | "description" | "note">; problems: Problems } {
  const problems: Record<string, string> = {};
  const price = (name: string, text: string) => {
    const read = readAmount(text, currency);
    if ("minor" in read) return read.minor;
    problems[name] = read.problem;
    return null;
  };
  const whole = (name: string, text: string, pattern = /^\d{1,15}$/) => {
    const typed = text.trim();
    if (pattern.test(typed)) return Number(typed);
    problems[name] = pattern.test("0.5") ? "Enter a number, 0 or more." : "Enter a whole number, 0 or more.";
    return 0;
  };
  const size = (key: string, name: string, text: string) => (key === "storage_bytes" ? Math.round(whole(name, text, /^\d{1,9}(\.\d{1,6})?$/) * GB) : whole(name, text));
  const limit = ([key, text]: [string, string]) => [key, (fields.unlimited as readonly string[]).includes(key) ? UNLIMITED : size(key, `entitlements.${key}`, text)];
  const input = {
    name: fields.name,
    description: fields.description,
    note: fields.note,
    monthlyMinor: price("monthlyMinor", fields.monthly),
    yearlyMinor: price("yearlyMinor", fields.yearly),
    trialDays: whole("trialDays", fields.trialDays),
    modules: fields.modules,
    entitlements: Object.fromEntries(Object.entries(fields.limits).map(limit)),
    addons: fields.addons.map(({ name, entitlement, amount, monthly, yearly }, index) => ({
      name, entitlement, amount: size(entitlement, `addons.${index}.amount`, amount), monthlyMinor: price(`addons.${index}.monthlyMinor`, monthly), yearlyMinor: price(`addons.${index}.yearlyMinor`, yearly),
    })),
  };
  const checked = operatorPlanCreate.safeParse(input);
  if (!checked.success) for (const { path, message } of checked.error.issues) problems[path.join(".")] ??= message;
  const { name: _name, description: _description, note: _note, ...rest } = input;
  // The checks do not wait for texts: until an add-on has a name of its own, they call it by its place.
  const contents = { ...rest, addons: input.addons.map((addon, index) => ({ ...addon, name: problems[`addons.${index}.name`] ? `Add-on ${index + 1}` : addon.name })) };
  const isText = (field: string) => /^(name|description|note|addons\.\d+\.name)$/.test(field);
  return {
    ...(checked.success && Object.keys(problems).length === 0 && { values: checked.data }),
    ...(Object.keys(problems).every(isText) && { contents: contents as Omit<OperatorPlanFields, "name" | "description" | "note"> }),
    problems,
  };
}

/** Asks the server what stops these contents from being sold, once the typing has paused. */
function useIssues(contents: object | undefined) {
  const text = contents && JSON.stringify(contents);
  const [asked, setAsked] = useState(text);
  useEffect(() => {
    const timer = setTimeout(() => setAsked(text), 800);
    return () => clearTimeout(timer);
  }, [text]);
  const query = useQuery({
    queryKey: ["plan-check", asked],
    queryFn: ({ signal }) => api<Schema["OperatorPlanIssuesResponse"]>("POST", "plans-check", { body: JSON.parse(asked ?? "{}"), signal }),
    enabled: asked !== undefined,
    placeholderData: keepPreviousData,
    staleTime: Number.POSITIVE_INFINITY,
  });
  return { query, behind: asked !== text || query.isPlaceholderData };
}

const sections = [
  { id: "general", title: "General" },
  { id: "pricing", title: "Pricing" },
  { id: "trial", title: "Trial" },
  { id: "modules", title: "Module access" },
  { id: "features", title: "Feature entitlements" },
  { id: "limits", title: "Usage limits" },
  { id: "addons", title: "Add-ons" },
  { id: "history", title: "Version history" },
] as const;
type SectionId = (typeof sections)[number]["id"];

function Section({ id, description, children }: { id: SectionId; description?: string; children: ReactNode }) {
  return (
    <section className="panel editor-section" id={`section-${id}`} tabIndex={-1} aria-labelledby={`title-${id}`}>
      <header className="panel-head">
        <div>
          <h2 id={`title-${id}`}>{sections.find((section) => section.id === id)?.title}</h2>
          {description && <p>{description}</p>}
        </div>
      </header>
      <div className="panel-body">{children}</div>
    </section>
  );
}

function SectionNav({ shown }: { shown: ReadonlyArray<(typeof sections)[number]> }) {
  const [current, setCurrent] = useState<string>("general");
  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        const seen = entries.find(({ isIntersecting }) => isIntersecting);
        if (seen) setCurrent(seen.target.id.replace("section-", ""));
      },
      { rootMargin: "-15% 0px -75% 0px" },
    );
    for (const { id } of shown) {
      const section = document.getElementById(`section-${id}`);
      if (section) observer.observe(section);
    }
    return () => observer.disconnect();
  }, [shown]);
  return (
    <nav className="subnav editor-nav" aria-label="Editor sections">
      {shown.map(({ id, title }) => (
        <button
          key={id}
          type="button"
          aria-current={current === id}
          onClick={() => {
            const section = document.getElementById(`section-${id}`);
            section?.scrollIntoView();
            section?.focus({ preventScroll: true });
            setCurrent(id);
          }}
        >
          {title}
        </button>
      ))}
    </nav>
  );
}

/** Writes the draft of a plan, or a new plan. It starts from the plan as first read, so that a later change by someone else is a conflict and not overwritten. */
function PlanEditor({ plan: first, catalogue, currency, onReload }: { plan?: PlanDetail; catalogue: Catalogue; currency: string; onReload?: () => Promise<void> }) {
  const { can } = useSession();
  const router = useRouter();
  const toast = useToast();
  const client = useQueryClient();
  const refresh = useRefresh();
  const form = useRef<HTMLFormElement>(null);
  const [plan, setPlan] = useState(first);
  const [saved, setSaved] = useState(() => fieldsOf(first?.draft?.contents ?? first?.published, catalogue, currency));
  const [fields, setFields] = useState(saved);
  const [errors, setErrors] = useState<Problems>({});
  const [failed, setFailed] = useState<unknown>();
  const [pending, setPending] = useState<"save" | "publish" | "reload">();
  const { values, contents, problems } = useMemo(() => read(fields, currency), [fields, currency]);
  const { query: check, behind } = useIssues(contents);
  const issues = check.data?.data;
  const dirty = JSON.stringify(fields) !== JSON.stringify(saved);
  const guard = useLeaveGuard(dirty);
  const actions = usePlanActions({
    onGone: () => router.push("/plans"),
    onPublished: () => router.push(`/plans/${plan?.code}`),
    onDiscarded: () => router.push(`/plans/${plan?.code}`),
  });
  const shown = useMemo(() => sections.filter(({ id }) => id !== "history" || first), [first]);

  function set(change: Partial<Fields>, ...solved: string[]) {
    setFields((before) => ({ ...before, ...change }));
    if (solved.some((field) => errors[field])) setErrors((before) => Object.fromEntries(Object.entries(before).filter(([field]) => !solved.includes(field))));
  }
  /** Shows what is wrong and goes to the first of it. */
  function point(wrong: Problems) {
    flushSync(() => setErrors(wrong));
    form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }

  async function save(): Promise<PlanDetail | undefined> {
    setFailed(undefined);
    if (!values) {
      point(problems);
      return undefined;
    }
    try {
      const { data } = plan
        ? await api<Schema["OperatorPlanResponse"]>("PUT", `plans/${encodeURIComponent(plan.code)}/draft`, { body: { ...values, version: plan.version } })
        : await api<Schema["OperatorPlanResponse"]>("POST", "plans", { body: values });
      client.setQueryData(["plan", data.code], { data });
      void refresh();
      setSaved(fields);
      setErrors({});
      setPlan(data);
      return data;
    } catch (error) {
      setFailed(error);
      if (error instanceof ApiFailure && Object.keys(error.details).length > 0) point(error.details);
      return undefined;
    }
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setPending("save");
    const data = await save();
    setPending(undefined);
    if (!data) return;
    toast(`Draft v${data.draftNumber} saved`);
    if (!plan) router.replace(`/plans/${data.code}/edit`);
  }
  async function publish() {
    if (pending) return;
    setPending("publish");
    const data = dirty || !plan?.draftNumber ? await save() : plan;
    setPending(undefined);
    if (data) actions.open("publish", data);
  }
  function show({ field }: PlanIssue) {
    const [group, key] = field.split(".");
    const selector = group === "addons" ? `[name="${field}.name"]` : group === "prices" ? '[name="monthlyMinor"]' : group === "modules" ? `[name="modules"]${key ? `[value="${key}"]` : ":enabled"}` : `[name="${field}"]`;
    form.current?.querySelector<HTMLElement>(selector)?.focus();
  }

  const nextNumber = plan ? (plan.draftNumber ?? plan.number + 1) : 1;
  const conflict = failed instanceof ApiFailure && failed.code === "VERSION_CONFLICT";
  const text = (name: "name" | "description" | "note") => ({ name, value: fields[name], error: errors[name], required: true, onChange: ({ target }: { target: { value: string } }) => set({ [name]: target.value }, name) });
  const limitField = ({ key, name, kind, module, unlimited }: Catalogue["entitlements"][number]) => {
    const field = `entitlements.${key}`;
    const endless = fields.unlimited.includes(key);
    const needed = catalogue.modules.find((each) => each.key === module);
    const storage = key === "storage_bytes";
    return (
      <div key={key} className="stack-sm">
        <TextField
          label={kind === "QUOTA" ? `${name} a month` : name}
          name={field}
          inputMode={storage ? "decimal" : "numeric"}
          autoComplete="off"
          value={endless ? "" : (fields.limits[key] ?? "")}
          disabled={endless}
          required={!endless}
          {...(endless && { placeholder: "Unlimited" })}
          {...(storage && { after: "GB" })}
          {...(needed && { hint: `Needs the module ${needed.name}` })}
          error={errors[field] ?? (key === "seats" ? errors.entitlements : undefined)}
          onChange={({ target }) => set({ limits: { ...fields.limits, [key]: target.value } }, field, "entitlements")}
        />
        {unlimited && (
          <label className="check">
            <input type="checkbox" checked={endless} aria-label={`Unlimited ${name}`} onChange={({ target }) => set({ unlimited: target.checked ? [...fields.unlimited, key] : fields.unlimited.filter((other) => other !== key) }, field)} />
            <span>Unlimited</span>
          </label>
        )}
      </div>
    );
  };

  return (
    <>
      <PageHeader
        title={plan ? (plan.draftNumber ? `Edit ${plan.name} v${nextNumber}` : `New draft of ${plan.name}`) : "Create plan"}
        badges={<VersionBadge state="DRAFT" />}
        description="Changes are saved as a draft. Customers see nothing of it until it is published."
      />
      {plan?.published && !plan.draftNumber && (
        <Callout tone="neutral" icon={Lock}>
          <strong>Version {plan.number} is published and can't change.</strong> Saving creates draft v{nextNumber}.{plan.subscribers > 0 && ` ${plural(plan.subscribers, "business stays", "businesses stay")} on the version they have.`}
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
          <strong>Someone else changed this plan meanwhile.</strong> Nothing was saved. Loading the latest replaces what you typed here.
        </Callout>
      ) : (
        failed !== undefined && <FailureCallout error={failed} />
      )}
      <div className="editor">
        <SectionNav shown={shown} />
        <form method="post" noValidate ref={form} id="plan-form" onSubmit={submit} className="stack">
          <Section id="general">
            <div className="form-grid">
              <TextField label="Plan name" maxLength={40} autoComplete="off" {...text("name")} />
              <TextField label="Version note" maxLength={120} autoComplete="off" hint="What changes and why. Customers don't see it." {...text("note")} />
              <TextArea label="Description" className="full" rows={2} maxLength={160} hint="Shown where customers choose a plan." {...text("description")} />
            </div>
          </Section>
          <Section id="pricing" description={`For one seat, in ${currency}, before tax. Publishing needs at least one price.`}>
            <div className="form-grid">
              <TextField label="Price per month" name="monthlyMinor" inputMode="decimal" autoComplete="off" before={symbolOf(currency)} hint="Empty: not sold by the month." value={fields.monthly} error={errors.monthlyMinor} onChange={({ target }) => set({ monthly: target.value }, "monthlyMinor")} />
              <TextField label="Price per year" name="yearlyMinor" inputMode="decimal" autoComplete="off" before={symbolOf(currency)} hint="Empty: not sold by the year." value={fields.yearly} error={errors.yearlyMinor} onChange={({ target }) => set({ yearly: target.value }, "yearlyMinor")} />
            </div>
          </Section>
          <Section id="trial">
            <div className="form-grid">
              <TextField label="Trial length" name="trialDays" required inputMode="numeric" autoComplete="off" after="days" hint="Up to 90. With 0, a new business can only read until it pays." value={fields.trialDays} error={errors.trialDays} onChange={({ target }) => set({ trialDays: target.value }, "trialDays")} />
            </div>
          </Section>
          <Section id="modules" description="What a business gets. Its own roles still decide what each member may do.">
            <div className="stack">
              <Callout tone="neutral">Businesses that move to this version can use only these modules. Data of a module they lose is kept, and hidden.</Callout>
              <fieldset>
                <legend className="sr-only">Modules in this plan</legend>
                <div className="module-grid">
                  {catalogue.modules.map(({ key, name, requires, availability }) => {
                    const chosen = fields.modules.includes(key);
                    const planned = availability === "PLANNED";
                    return (
                      <div key={key} className="module-pick">
                        <label className="check">
                          <input
                            type="checkbox"
                            name="modules"
                            value={key}
                            checked={chosen}
                            // One that is in the draft can always be taken out.
                            disabled={planned && !chosen}
                            onChange={({ target }) => set({ modules: catalogue.modules.flatMap(({ key: each }) => ((each === key ? target.checked : fields.modules.includes(each)) ? [each] : [])) }, "modules")}
                          />
                          <span>
                            {name}
                            <span className="xsmall muted block">{requires.length > 0 ? `Needs ${requires.map((each) => catalogue.modules.find((module) => module.key === each)?.name).join(", ")}` : "Needs nothing else"}</span>
                          </span>
                        </label>
                        {availability !== "GENERAL" && <Badge tone={planned ? "neutral" : "info"}>{planned ? "Planned" : availability === "BETA" ? "Beta" : "Preview"}</Badge>}
                      </div>
                    );
                  })}
                </div>
              </fieldset>
            </div>
          </Section>
          <Section id="features">
            <div className="form-grid">{catalogue.entitlements.filter(({ kind }) => kind === "NUMBER").map(limitField)}</div>
          </Section>
          <Section id="limits" description="0 means not included. Allowances a month start again every month.">
            <div className="form-grid">{catalogue.entitlements.filter(({ kind }) => kind !== "NUMBER").map(limitField)}</div>
          </Section>
          <Section id="addons" description="What can be bought on top: once for the whole subscription, not for each seat.">
            <Addons
              addons={fields.addons}
              catalogue={catalogue}
              currency={currency}
              errors={errors}
              soldBy={{ month: fields.monthly.trim() !== "", year: fields.yearly.trim() !== "" }}
              onChange={(addons, ...solved) => set({ addons }, "addons", ...solved)}
            />
          </Section>
          {first && (
            <Section id="history">
              <PastVersions code={first.code} currency={currency} />
            </Section>
          )}
        </form>
        <aside className="panel editor-checks" aria-label="Checks">
          <div className="panel-body stack-sm" aria-live="polite">
            <Checks issues={issues} behind={behind} unreadable={!contents} error={check.isError ? check.error : undefined} onRetry={() => check.refetch()} retrying={check.isFetching} onShow={show} />
          </div>
        </aside>
      </div>
      <div className="save-bar">
        <span className="small muted grow" role="status">
          {dirty ? "Unsaved changes" : plan?.draftNumber ? `Draft v${plan.draftNumber} saved` : "Nothing to save yet"}
        </span>
        {plan && actions.allowed("discard", plan) && (
          <Button variant="ghost" onClick={() => actions.open("discard", plan)}>
            {plan.published ? "Discard draft" : "Delete plan"}
          </Button>
        )}
        <LinkButton href={plan ? `/plans/${plan.code}` : "/plans"}>Cancel</LinkButton>
        <Button type="submit" form="plan-form" {...(!plan && { variant: "primary" as const })} pending={pending === "save"} pendingLabel="Saving…">
          Save draft
        </Button>
        {plan && can("plans.publish") && (
          <Button variant="primary" icon={Rocket} onClick={publish} pending={pending === "publish"} pendingLabel="Saving…">
            Publish v{nextNumber}
          </Button>
        )}
      </div>
      {actions.dialog}
      {guard}
    </>
  );
}

interface AddonsProps {
  addons: readonly AddonFields[];
  catalogue: Catalogue;
  currency: string;
  errors: Problems;
  /** An add-on needs a price for every way in which the plan is paid. */
  soldBy: { month: boolean; year: boolean };
  onChange: (addons: readonly AddonFields[], ...solved: string[]) => void;
}
function Addons({ addons, catalogue, currency, errors, soldBy, onChange }: AddonsProps) {
  const add = useRef<HTMLButtonElement>(null);
  const choices = catalogue.entitlements.filter(({ kind }) => kind !== "NUMBER");
  const [initial] = choices;
  /** With a row, the places of those after it change, so what was wrong with any of them is looked at anew. */
  const allErrors = () => Object.keys(errors).filter((field) => field.startsWith("addons."));
  const full = addons.length >= MAX_ADDONS;
  return (
    <div className="stack">
      {addons.length === 0 && <p className="small muted">No add-ons. The plan is sold as it is.</p>}
      {addons.map((addon, index) => {
        const field = `addons.${index}`;
        const storage = addon.entitlement === "storage_bytes";
        const limit = choices.find(({ key }) => key === addon.entitlement);
        const change = (part: Partial<AddonFields>, name: string) => onChange(addons.map((each) => (each === addon ? { ...each, ...part } : each)), `${field}.${name}`);
        const text = (key: "name" | "amount" | "monthly" | "yearly", name: string) => ({ name: `${field}.${name}`, value: addon[key], error: errors[`${field}.${name}`], autoComplete: "off", onChange: ({ target }: { target: { value: string } }) => change({ [key]: target.value }, name) });
        return (
          <fieldset key={addon.id} className="addon-card">
            <legend className="sr-only">Add-on {index + 1}</legend>
            <div className="row between">
              <h3 className="small">{addon.name.trim() || `Add-on ${index + 1}`}</h3>
              <Button
                small
                variant="ghost"
                icon={Trash2}
                aria-label={`Remove ${addon.name.trim() || `add-on ${index + 1}`}`}
                onClick={() => {
                  onChange(addons.filter((each) => each !== addon), ...allErrors());
                  add.current?.focus();
                }}
              >
                Remove
              </Button>
            </div>
            <div className="form-grid">
              <TextField label="Add-on name" className="full" required maxLength={40} hint="Shown to customers." {...text("name", "name")} />
              <SelectField label="Raises" name={`${field}.entitlement`} required value={addon.entitlement} error={errors[`${field}.entitlement`]} onChange={({ target }) => change({ entitlement: target.value as AddonFields["entitlement"] }, "entitlement")}>
                {choices.map(({ key, name, kind }) => (
                  <option key={key} value={key}>
                    {kind === "QUOTA" ? `${name} a month` : name}
                  </option>
                ))}
              </SelectField>
              <TextField label="By" required inputMode={storage ? "decimal" : "numeric"} {...(storage && { after: "GB" })} {...(limit?.kind === "QUOTA" && { hint: "Every month, also when it is paid by the year." })} {...text("amount", "amount")} />
              <TextField label="Add-on price per month" inputMode="decimal" before={symbolOf(currency)} required={soldBy.month} {...text("monthly", "monthlyMinor")} />
              <TextField label="Add-on price per year" inputMode="decimal" before={symbolOf(currency)} required={soldBy.year} {...text("yearly", "yearlyMinor")} />
            </div>
          </fieldset>
        );
      })}
      {errors.addons && (
        <span className="error-text" role="alert">
          <Icon of={CircleAlert} />
          {errors.addons}
        </span>
      )}
      <div className="row-wrap">
        <Button
          ref={add}
          icon={Plus}
          disabled={full || !initial}
          onClick={() => {
            const id = Math.max(-1, ...addons.map((addon) => addon.id)) + 1;
            if (initial) flushSync(() => onChange([...addons, { id, name: "", entitlement: initial.key as AddonFields["entitlement"], amount: "", monthly: "", yearly: "" }]));
            document.querySelector<HTMLElement>(`[name="addons.${addons.length}.name"]`)?.focus();
          }}
        >
          Add an add-on
        </Button>
        {full && <span className="small muted">A plan can have up to {MAX_ADDONS}.</span>}
      </div>
    </div>
  );
}

function Checks({ issues, behind, unreadable, error, onRetry, retrying, onShow }: { issues: Schema["OperatorPlanIssues"] | undefined; behind: boolean; unreadable: boolean; error: unknown; onRetry: () => void; retrying: boolean; onShow: (issue: PlanIssue) => void }) {
  const list = (tone: "danger" | "warning", entries: readonly PlanIssue[]) =>
    entries.length > 0 && (
      <ul className="check-list" data-tone={tone}>
        {entries.map((issue) => (
          <li key={`${issue.field}-${issue.message}`}>
            <Icon of={tone === "danger" ? CircleX : TriangleAlert} />
            <button type="button" onClick={() => onShow(issue)}>
              {issue.message}
            </button>
          </li>
        ))}
      </ul>
    );
  const heading = (badge?: ReactNode) => (
    <div className="row between">
      <h2 className="small">Before publishing</h2>
      {badge}
    </div>
  );
  if (unreadable) {
    return (
      <>
        {heading()}
        <p className="small muted">Checked again once every number can be read.</p>
      </>
    );
  }
  if (error !== undefined) return <RefreshFailure what="The checks" error={error} onRetry={onRetry} retrying={retrying} />;
  if (!issues) {
    return (
      <>
        {heading()}
        <Loading label="Checking">
          <Skeleton width="80%" />
          <Skeleton width="60%" />
        </Loading>
      </>
    );
  }
  const { errors, warnings } = issues;
  return (
    <>
      {heading(behind ? <Badge>Checking…</Badge> : errors.length > 0 ? <Badge tone="danger">{plural(errors.length, "error")}</Badge> : <Badge tone="success" icon={CircleCheck}>Ready</Badge>)}
      {list("danger", errors)}
      {list("warning", warnings)}
      {errors.length + warnings.length === 0 && <p className="small muted">Nothing stands in the way.</p>}
    </>
  );
}

function PastVersions({ code, currency }: { code: string; currency: string }) {
  const query = useVersions(code);
  if (!query.data) {
    return query.isError ? (
      <ErrorState error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />
    ) : (
      <Loading>
        <Skeleton width="70%" />
        <Skeleton width="55%" />
      </Loading>
    );
  }
  return (
    <ul className="stack-sm">
      {query.data.data.map(({ number, state, note, publishedAt, monthlyMinor, yearlyMinor }) => (
        <li key={number} className="row between change-line">
          <span className="grow small">
            <span className="medium">v{number}</span> <span className="secondary">{note}</span>
            <span className="xsmall muted block">
              {publishedAt ? `Published ${date(publishedAt)}` : "Not published"} · {monthlyMinor === null ? `${priceText(yearlyMinor, currency)} a year` : `${priceText(monthlyMinor, currency)} a month`}
            </span>
          </span>
          <VersionBadge state={state} />
        </li>
      ))}
    </ul>
  );
}
