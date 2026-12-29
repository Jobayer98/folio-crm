"use client";
import { Flag, SlidersHorizontal } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Fragment, useState } from "react";
import { AccessChain, AvailabilityBadge, ChangeHistory, FlagBadge, availabilities } from "../../components/feature-access";
import { Button, Callout, ErrorState, KeyValues, NotFoundState, PageHeader, Panel, RefreshFailure, State } from "../../components/ui";
import { isMissing } from "../../lib/api";
import { number, plural } from "../../lib/format";
import { Page, PageSkeleton, useSession } from "../shell/public";
import { AvailabilityDialog } from "./availability-dialog";
import { type ModuleDetail, useModule, useModules } from "./data";

/** One module: who can have it, what holds it back, and every change. */
export function ModulePage() {
  const { moduleKey } = useParams<{ moduleKey: string }>();
  const { can } = useSession();
  const query = useModule(moduleKey, can("features.view"));
  const module = query.data;
  return (
    <Page title={module?.name ?? "Module"} permission="features.view" parent={{ label: "Modules & Features", href: "/modules" }}>
      {module ? (
        <>
          {query.isError && <RefreshFailure what="This module" error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />}
          <Detail module={module} />
        </>
      ) : query.isError ? (
        <div className="panel">
          {isMissing(query.error) ? <NotFoundState what="Module" back="/modules" backLabel="Back to modules" /> : <ErrorState error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />}
        </div>
      ) : (
        <PageSkeleton />
      )}
    </Page>
  );
}

function Detail({ module }: { module: ModuleDetail }) {
  const { can } = useSession();
  const [changing, setChanging] = useState(false);
  const all = useModules().data ?? [];
  const { key, name, description, availability, built, requires, plans, businesses, flagList, history } = module;
  const chips = (keys: readonly string[]) =>
    keys.length === 0 ? (
      "Nothing"
    ) : (
      <span className="chips">
        {keys.map((each) => (
          <Link key={each} className="chip" href={`/modules/${each}`}>
            {all.find((other) => other.key === each)?.name ?? each}
          </Link>
        ))}
      </span>
    );
  return (
    <>
      <PageHeader
        title={name}
        description={description}
        badges={<AvailabilityBadge availability={availability} />}
        actions={
          can("features.manage") &&
          built && (
            <Button icon={SlidersHorizontal} onClick={() => setChanging(true)}>
              Change availability
            </Button>
          )
        }
      />
      {!built && <Callout tone="neutral">This module is not built yet. It stays planned until a release brings it.</Callout>}
      <Panel title="How access is decided" description="Every step must allow it">
        <AccessChain
          details={[
            `${availabilities[availability].label}. ${availabilities[availability].text}`,
            flagList.length ? `${plural(flagList.length, "flag controls", "flags control")} parts of it.` : "No flag. Nothing is held back.",
            plans.length ? `In ${plans.map((plan) => plan.name).join(", ")}.` : "In no plan on sale.",
          ]}
        />
      </Panel>
      <div className="grid cols-main align-start">
        <div className="stack">
          <Panel title="Feature flags" flush>
            {flagList.length === 0 ? (
              <State icon={Flag} title="No flags">
                Every part of this module is released to all businesses that have it.
              </State>
            ) : (
              <ul className="list">
                {flagList.map((flag) => (
                  <li key={flag.id}>
                    <Link className="row-link" href={`/flags/${flag.id}`}>
                      <span className="grow">
                        <span className="medium block">{flag.name}</span>
                        <span className="xsmall muted block mono">{flag.key}</span>
                      </span>
                      <FlagBadge enabled={flag.enabled} stage={{ enabled: flag.productionOn, rollout: flag.productionRollout }} />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
          <Panel title="Change history">
            <ChangeHistory entries={history} empty="Nobody has changed the availability of this module." />
          </Panel>
        </div>
        <Panel title="Details">
          <KeyValues
            pairs={[
              ["Key", <span key="key" className="mono">{key}</span>],
              ["Needs", chips(requires)],
              ["Needed by", chips(all.filter((other) => other.requires.includes(key)).map((other) => other.key))],
              [
                "Plans",
                plans.length === 0 ? (
                  "None"
                ) : (
                  <span key="plans">
                    {plans.map((plan, index) => (
                      <Fragment key={plan.code}>
                        {index > 0 && ", "}
                        {can("plans.view") ? <Link href={`/plans/${plan.code}`}>{plan.name}</Link> : plan.name}
                      </Fragment>
                    ))}
                  </span>
                ),
              ],
              ["Businesses", `${number(businesses)} can use it now`],
            ]}
          />
        </Panel>
      </div>
      {changing && <AvailabilityDialog module={module} close={() => setChanging(false)} />}
    </>
  );
}
