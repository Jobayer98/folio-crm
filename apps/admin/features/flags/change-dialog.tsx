"use client";
import { useState } from "react";
import { ConfirmDialog, useToast } from "../../components/overlays";
import { ErrorState } from "../../components/ui";
import { ApiFailure, api } from "../../lib/api";
import { number, plural } from "../../lib/format";
import { BusinessChoice, type Chosen } from "./business-choice";
import { type Change, type FlagDetail, environmentNames, environments, usePreview, useRefresh } from "./data";

/** What is about to change. A new rule for a business is still to be filled in, in the dialog. */
export type Wanted = Exclude<Change, { kind: "ADD_TARGET" | "REMOVE_TARGET" }> | { kind: "REMOVE_TARGET"; businessId: string; name: string } | { kind: "ADD_TARGET" };

interface Words {
  title: string;
  confirm: string;
  done: string;
  danger?: boolean;
  /** What the numbers do not say. */
  note: string;
}
function wordsFor(flag: FlagDetail, wanted: Wanted): Words {
  switch (wanted.kind) {
    case "GLOBAL":
      return wanted.enabled
        ? { title: `Turn the global switch of ${flag.name} on?`, confirm: "Turn on", done: "Global switch turned on", note: "The settings of each environment apply again." }
        : { title: `Turn ${flag.name} off everywhere?`, confirm: "Turn off everywhere", done: "Turned off everywhere", danger: true, note: "It goes off within a minute, also for businesses that are always on. The rollout and the rules are kept." };
    case "ENVIRONMENT": {
      const place = environmentNames[wanted.environment];
      return wanted.enabled
        ? { title: `Turn ${flag.name} on in ${place.toLowerCase()}?`, confirm: "Turn on", done: `On in ${place.toLowerCase()}`, note: `The rollout is ${flag[wanted.environment].rollout}%.` }
        : { title: `Turn ${flag.name} off in ${place.toLowerCase()}?`, confirm: "Turn off", done: `Off in ${place.toLowerCase()}`, danger: true, note: "Also for businesses that are always on. The rollout and the rules are kept." };
    }
    case "ROLLOUT": {
      const now = flag[wanted.environment].rollout;
      return {
        title: `Set the ${wanted.environment} rollout to ${wanted.rollout}%?`,
        confirm: "Change rollout",
        done: `Rollout is ${wanted.rollout}%`,
        danger: wanted.rollout < now,
        note: wanted.rollout < now ? "Those that drop out lose the feature within a minute." : "Businesses that have it keep it.",
      };
    }
    case "ADD_TARGET":
      return { title: "Add a rule for a business", confirm: "Add rule", done: "Rule added", note: "The rule wins over the rollout, in every environment that is on." };
    case "REMOVE_TARGET":
      return { title: `Remove the rule for ${wanted.name}?`, confirm: "Remove rule", done: "Rule removed", note: `${wanted.name} follows the rollout again.` };
  }
}

function send(flag: FlagDetail, change: Change, reason: string | undefined) {
  const { version } = flag;
  const post = (path: string, body: object) => api("POST", `flags/${flag.id}/${path}`, { body: { version, reason, ...body } });
  switch (change.kind) {
    case "GLOBAL":
      return post("global", { enabled: change.enabled });
    case "ENVIRONMENT":
      return post(`environments/${change.environment}`, { enabled: change.enabled });
    case "ROLLOUT":
      return post(`environments/${change.environment}/rollout`, { rollout: change.rollout });
    case "ADD_TARGET":
      return post("targets", { businessId: change.businessId, included: change.included });
    case "REMOVE_TARGET":
      return post(`targets/${change.businessId}/remove`, {});
  }
}

/** Every change of a flag: how many businesses gain and lose the feature, then a reason (BR-OPS-031). */
export function ChangeDialog({ flag, wanted, close }: { flag: FlagDetail; wanted: Wanted; close: () => void }) {
  const refresh = useRefresh();
  const toast = useToast();
  const [business, setBusiness] = useState<Chosen>();
  const [included, setIncluded] = useState(true);
  const change: Change | undefined = wanted.kind === "ADD_TARGET" ? business && { kind: "ADD_TARGET", businessId: business.id, included } : wanted.kind === "REMOVE_TARGET" ? { kind: "REMOVE_TARGET", businessId: wanted.businessId } : wanted;
  const preview = usePreview(flag, change);
  const { title, confirm, done, danger, note } = wordsFor(flag, wanted);
  const effects = change && preview.data;
  const lines = effects
    ? environments.map((environment) => {
        const { before, after, gain, lose } = effects[environment];
        const moved = [gain > 0 && plural(gain, "gains it", "gain it"), lose > 0 && plural(lose, "loses it", "lose it")].filter(Boolean).join(", ");
        return `${environmentNames[environment]}: ${moved ? `${number(before)} → ${plural(after, "business has", "businesses have")} it (${moved}).` : `${plural(after, "business has", "businesses have")} it, as now.`}`;
      })
    : change
      ? [preview.isError ? "The effect could not be counted." : "Counting the businesses…"]
      : ["Choose a business to see what the rule does."];
  return (
    <ConfirmDialog
      open
      onOpenChange={close}
      title={title}
      confirmLabel={confirm}
      danger={danger ?? false}
      reason
      impact={[...lines, note]}
      waiting={change !== undefined && !effects}
      {...(!change && { missing: { name: "business", message: "Choose a business." } })}
      onConfirm={async ({ reason }) => {
        if (!change) return;
        try {
          await send(flag, change, reason);
        } catch (error) {
          if (error instanceof ApiFailure && error.status === 409) await refresh();
          throw error;
        }
        void refresh();
        toast(done);
      }}
    >
      {change && preview.isError && <ErrorState error={preview.error} onRetry={() => preview.refetch()} retrying={preview.isFetching} />}
      {wanted.kind === "ADD_TARGET" && (
        <>
          <BusinessChoice chosen={business} onChange={setBusiness} without={flag.targetList.map(({ businessId }) => businessId)} />
          <fieldset>
            <legend className="small medium">Rule</legend>
            <div className="radio-cards">
              {[
                { value: true, label: "Always on", text: "Has it at any percentage" },
                { value: false, label: "Always off", text: "Never has it" },
              ].map((rule) => (
                <label key={rule.label} className="radio-card">
                  <input type="radio" name="rule" checked={included === rule.value} onChange={() => setIncluded(rule.value)} />
                  <span>
                    {rule.label}
                    <span className="sub">{rule.text}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
        </>
      )}
    </ConfirmDialog>
  );
}
