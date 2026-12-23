"use client";
import type { RuleEntity } from "@folio/contracts/automation";
import { TriangleAlert } from "lucide-react";
import { Checkbox } from "../../components/ui/checkbox";
import { permissionLabel } from "../tenancy/public";
import { neededBy, type RuleDraft } from "./draft";

/** The permissions the author gives the rule. What its steps need is offered; seeing the records always comes with it. */
export function Ceiling({
  draft,
  entity,
  disabled,
  error,
  onChange,
}: {
  draft: RuleDraft;
  entity: RuleEntity | null;
  disabled: boolean;
  error: string | undefined;
  onChange: (ceiling: string[]) => void;
}) {
  const needed = entity ? neededBy(draft.steps, entity) : [];
  const [read] = needed;
  const shown = [...new Set([...needed, ...draft.ceiling])];
  return (
    <section aria-labelledby="ceiling-title" className="grid min-w-0 gap-4 rounded-surface border border-border-subtle bg-surface p-5">
      <h3 id="ceiling-title" className="m-0 text-base font-semibold text-ink">
        What this rule may do
      </h3>
      {shown.length === 0 ? (
        <p className="m-0 text-sm text-ink-muted">Choose what starts the rule first.</p>
      ) : (
        <fieldset disabled={disabled} aria-labelledby="ceiling-title" aria-describedby="ceiling-note" className="m-0 grid gap-2.5 border-0 p-0">
          {shown.map((permission) => {
            const on = draft.ceiling.includes(permission);
            const id = `may-${permission.replace(".", "-")}`;
            const missing = needed.includes(permission) && !on;
            return (
              <div key={permission} className="grid gap-1">
                <div className="flex items-center gap-2">
                  <Checkbox
                    id={id}
                    checked={on}
                    disabled={disabled || (permission === read && on)}
                    aria-describedby={missing ? `${id}-note` : undefined}
                    onCheckedChange={(checked) => onChange(checked === true ? [...draft.ceiling, permission] : draft.ceiling.filter((one) => one !== permission))}
                  />
                  <label htmlFor={id} className="text-sm text-ink">
                    {permissionLabel(permission)}
                  </label>
                </div>
                {missing && (
                  <span id={`${id}-note`} className="flex items-start gap-1.5 pl-6 text-meta text-warning">
                    <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />A step needs this and will fail without it.
                  </span>
                )}
              </div>
            );
          })}
        </fieldset>
      )}
      {error && (
        <p role="alert" className="m-0 text-sm text-danger">
          {error}
        </p>
      )}
      <p id="ceiling-note" className="m-0 text-meta text-ink-muted">
        The rule acts as itself, never more than its author can do. It pauses if its author leaves or stops being an Owner or Admin.
      </p>
    </section>
  );
}
