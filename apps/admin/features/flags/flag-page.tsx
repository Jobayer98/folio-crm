"use client";
import { Building2, CircleCheck, CircleMinus, CircleSlash, Plus, Power, PowerOff, X } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { ChangeHistory, FlagBadge } from "../../components/feature-access";
import { Switch } from "../../components/fields";
import { Badge, Button, Callout, ErrorState, NotFoundState, PageHeader, Panel, RefreshFailure, State } from "../../components/ui";
import { isMissing } from "../../lib/api";
import { date, number } from "../../lib/format";
import { Page, PageSkeleton, useSession } from "../shell/public";
import { BusinessChoice, type Chosen } from "./business-choice";
import { ChangeDialog, type Wanted } from "./change-dialog";
import { type Environment, type FlagDetail, type Verdict, environmentNames, environments, useCheck, useFlag, usePreview } from "./data";

/** One flag: where it is on, for whom, why, and every change. */
export function FlagPage() {
  const { flagId } = useParams<{ flagId: string }>();
  const { can } = useSession();
  const query = useFlag(flagId, can("features.view"));
  const flag = query.data;
  return (
    <Page title={flag?.name ?? "Flag"} permission="features.view" parent={{ label: "Feature Flags", href: "/flags" }}>
      {flag ? (
        <>
          {query.isError && <RefreshFailure what="This flag" error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />}
          <Detail flag={flag} />
        </>
      ) : query.isError ? (
        <div className="panel">
          {isMissing(query.error) ? <NotFoundState what="Flag" back="/flags" backLabel="Back to flags" /> : <ErrorState error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />}
        </div>
      ) : (
        <PageSkeleton />
      )}
    </Page>
  );
}

function Detail({ flag }: { flag: FlagDetail }) {
  const { can } = useSession();
  const manage = can("features.manage");
  const [environment, setEnvironment] = useState<Environment>(flag.environment);
  const [wanted, setWanted] = useState<Wanted>();
  const { name, key, description, enabled, module, moduleName, moduleAvailability, targetList, history, createdAt } = flag;
  const stage = flag[environment];
  return (
    <>
      <PageHeader
        title={name}
        description={description}
        meta={
          <>
            <span className="mono">{key}</span>
            <Link href={`/modules/${module}`}>{moduleName}</Link>
            <span>Created {date(createdAt)}</span>
          </>
        }
        actions={
          manage && (
            <Button icon={enabled ? PowerOff : Power} variant={enabled ? "danger-soft" : "primary"} onClick={() => setWanted({ kind: "GLOBAL", enabled: !enabled })}>
              {enabled ? "Turn off everywhere" : "Turn global switch on"}
            </Button>
          )
        }
      />
      {!enabled && (
        <Callout tone="danger" icon={PowerOff}>
          <strong>Off everywhere.</strong> The settings below are kept and have no effect until the global switch is on.
        </Callout>
      )}
      {moduleAvailability === "PLANNED" && <Callout tone="warning">The module {moduleName} is planned, so no business has this feature, whatever the flag says.</Callout>}
      <fieldset className="segmented">
        <legend className="sr-only">Environment</legend>
        {environments.map((each) => (
          <button key={each} type="button" aria-pressed={each === environment} onClick={() => setEnvironment(each)}>
            {environmentNames[each]}
          </button>
        ))}
      </fieldset>
      <div className="grid cols-main align-start">
        <div className="stack">
          <Panel title={`Rollout in ${environmentNames[environment].toLowerCase()}`} {...(environment === flag.environment && { description: "The environment of this server" })} actions={<FlagBadge enabled={enabled} stage={stage} />}>
            <div className="stack">
              <div className="row between">
                <div>
                  <div className="medium small">On in {environmentNames[environment].toLowerCase()}</div>
                  <div className="xsmall muted">Off hides it from everyone here, also from businesses that are always on.</div>
                </div>
                <Switch label={`On in ${environmentNames[environment].toLowerCase()}`} checked={stage.enabled} disabled={!manage} onChange={() => setWanted({ kind: "ENVIRONMENT", environment, enabled: !stage.enabled })} />
              </div>
              <Rollout key={`${environment} ${stage.rollout}`} flag={flag} environment={environment} manage={manage} onSave={(rollout) => setWanted({ kind: "ROLLOUT", environment, rollout })} />
            </div>
          </Panel>
          <Panel
            title="Rules for single businesses"
            description="They win over the rollout, in every environment"
            flush
            actions={
              manage && (
                <Button small icon={Plus} onClick={() => setWanted({ kind: "ADD_TARGET" })}>
                  Add rule
                </Button>
              )
            }
          >
            {targetList.length === 0 ? (
              <State icon={Building2} title="No rules">
                Every business follows the rollout.
              </State>
            ) : (
              <ul className="list">
                {targetList.map(({ businessId, name: business, included }) => (
                  <li key={businessId}>
                    <span className="grow truncate">{can("businesses.view") ? <Link href={`/businesses/${businessId}`}>{business}</Link> : business}</span>
                    <Badge tone={included ? "success" : "neutral"} icon={included ? CircleCheck : CircleSlash}>
                      {included ? "Always on" : "Always off"}
                    </Badge>
                    {manage && <Button small variant="ghost" icon={X} aria-label={`Remove the rule for ${business}`} onClick={() => setWanted({ kind: "REMOVE_TARGET", businessId, name: business })} />}
                  </li>
                ))}
              </ul>
            )}
          </Panel>
          <Panel title="Change history">
            <ChangeHistory entries={history} empty="Every change is listed here, with its reason." />
          </Panel>
        </div>
        <div className="stack">
          <Panel title="How it is decided">
            <ol className="steps small">
              <li>Module planned, or global switch off: off.</li>
              <li>Off in the environment: off.</li>
              <li>A rule for the business: the rule.</li>
              <li>Otherwise its place in the rollout. It never changes.</li>
            </ol>
            <p className="xsmall muted">The plan of the business and the role of the member must allow it as well.</p>
          </Panel>
          <Check flag={flag} environment={environment} />
        </div>
      </div>
      {wanted && <ChangeDialog flag={flag} wanted={wanted} close={() => setWanted(undefined)} />}
    </>
  );
}

const PAUSE_MS = 200;

function Rollout({ flag, environment, manage, onSave }: { flag: FlagDetail; environment: Environment; manage: boolean; onSave: (rollout: number) => void }) {
  const saved = flag[environment].rollout;
  const [value, setValue] = useState(saved);
  const [settled, setSettled] = useState(saved);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), PAUSE_MS);
    return () => clearTimeout(timer);
  }, [value]);
  const changed = value !== saved;
  const preview = usePreview(flag, changed && settled === value ? { kind: "ROLLOUT", environment, rollout: value } : undefined);
  const now = flag.reach[environment];
  const { active, eligible } = flag.reach;
  const after = preview.data?.[environment].after;
  const counted = !changed ? `${number(now)} of ${number(active)} active businesses have it now.` : after !== undefined ? `${number(after)} of ${number(active)} would have it (now ${number(now)}).` : preview.isError ? "The effect could not be counted. It is counted again before you confirm." : "Counting…";
  return (
    <div className="field">
      <label htmlFor="rollout">Percentage of businesses</label>
      <div className="row">
        <input id="rollout" className="range grow" type="range" min={0} max={100} step={5} value={value} disabled={!manage} aria-valuetext={`${value}%`} aria-describedby="rollout-effect" onChange={({ target }) => setValue(Number(target.value))} />
        <output className="num strong rollout-value" htmlFor="rollout">
          {value}%
        </output>
      </div>
      <span className="hint" id="rollout-effect" aria-live="polite">
        {counted} {eligible < active && `${number(eligible)} have the module in their plan.`}
      </span>
      {manage && (
        <div className="row between">
          <span className="xsmall muted">A business keeps its place as the percentage grows.</span>
          <Button variant="primary" small disabled={!changed} onClick={() => onSave(value)}>
            Save rollout
          </Button>
        </div>
      )}
    </div>
  );
}

const verdicts: Record<Verdict, string> = {
  BUSINESS_CLOSED: "The business is suspended or being erased.",
  MODULE_HIDDEN: "The module is planned, or one it needs is.",
  STOPPED: "The global switch is off.",
  ENVIRONMENT_OFF: "The flag is off in this environment.",
  EXCLUDED: "A rule keeps it always off for this business.",
  OUTSIDE_ROLLOUT: "The rollout has not reached this business.",
  NOT_IN_PLAN: "The plan of the business does not include the module.",
  INCLUDED: "A rule keeps it always on for this business.",
  IN_ROLLOUT: "The business is inside the rollout.",
};

function Check({ flag, environment }: { flag: FlagDetail; environment: Environment }) {
  const [business, setBusiness] = useState<Chosen>();
  const check = useCheck(flag.id, business?.id, environment);
  return (
    <Panel title="Check a business" description={`In ${environmentNames[environment].toLowerCase()}`}>
      <div className="stack">
        <BusinessChoice chosen={business} onChange={setBusiness} />
        {business && (
          <div role="status">
            {check.isError && !check.data ? (
              <ErrorState error={check.error} onRetry={() => check.refetch()} retrying={check.isFetching} />
            ) : check.data ? (
              <Callout tone={check.data.on ? "success" : "neutral"} icon={check.data.on ? CircleCheck : CircleMinus}>
                <strong>
                  {check.data.on ? "On" : "Off"} for {check.data.name}.
                </strong>{" "}
                {verdicts[check.data.verdict]}
                {(check.data.verdict === "OUTSIDE_ROLLOUT" || check.data.verdict === "IN_ROLLOUT") && ` It has it above ${check.data.place}%.`}
              </Callout>
            ) : (
              <p className="small muted">Checking…</p>
            )}
          </div>
        )}
      </div>
    </Panel>
  );
}
