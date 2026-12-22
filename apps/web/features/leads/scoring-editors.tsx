"use client";
import { scoreFields, scoringLimits } from "@folio/contracts/scoring";
import { ArrowDown, ArrowUp, Ellipsis, Gauge, Plus, TriangleAlert, X } from "lucide-react";
import { useMemo } from "react";
import { FormField } from "../../components/shared/form-field";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "../../components/ui/dropdown-menu";
import { cn } from "../../lib/cn";
import { describeFilter, type FieldDescriptor } from "../analytics/public";
import { bandRange, bandTone, pointsText } from "./score-badge";
import { modelOf, newRowId, risingBands, wholeNumber, type DraftBand, type DraftRule, type ScoringDraft, type ScoringErrors } from "./scoring-draft";

const cell = "px-4 py-3 max-md:p-0";

function GroupProblem({ text }: { text: string | undefined }) {
  if (!text) return null;
  return (
    <p role="alert" data-problem="" tabIndex={-1} className="m-0 text-sm text-danger outline-none">
      {text}
    </p>
  );
}

/** The rules as sentences with their points; each opens in a dialog. */
export function RulesEditor({
  draft,
  fields,
  errors,
  nameOf,
  note,
  onEdit,
  onChange,
}: {
  draft: ScoringDraft;
  fields: readonly FieldDescriptor[];
  errors: ScoringErrors;
  nameOf: (field: FieldDescriptor, value: string) => string | undefined;
  /** Which version is in use, before the explanation. */
  note: string;
  onEdit: (rule: DraftRule | null) => void;
  onChange: (rules: DraftRule[]) => void;
}) {
  const { rules } = draft;
  const usable = useMemo(() => fields.filter((field) => !scoreFields.has(field.key)), [fields]);
  // A rule that no longer works is marked as soon as the page opens, not only after a save.
  const problems = useMemo(() => {
    const result = modelOf(draft, fields);
    return "errors" in result ? result.errors : {};
  }, [draft, fields]);
  const move = (place: number, by: -1 | 1) => {
    const next = [...rules];
    const [rule] = next.splice(place, 1);
    if (rule) next.splice(place + by, 0, rule);
    onChange(next);
  };
  const add = (
    <Button id="add-rule" size="sm" variant={rules.length ? "ghost" : "primary"} disabled={rules.length >= scoringLimits.rules} onClick={() => onEdit(null)}>
      <Plus aria-hidden="true" />
      Add rule
    </Button>
  );
  return (
    <section aria-labelledby="rules-title" className="grid min-w-0 gap-3">
      <div className="grid gap-0.5">
        <h3 id="rules-title" className="m-0 text-base font-semibold text-ink">
          Rules
        </h3>
        <p className="m-0 text-sm text-ink-muted">{note}A lead gets the points of every rule it meets.</p>
      </div>
      <GroupProblem text={errors.rules} />
      {rules.length === 0 ? (
        <div className="grid justify-items-center gap-2 rounded-surface border border-border-subtle bg-surface px-6 py-10 text-center">
          <Gauge className="box-content size-5 rounded-control border border-border-subtle bg-surface-subtle p-2.5 text-ink-subtle" aria-hidden="true" />
          <h4 className="m-0 text-base font-semibold text-ink">No rules yet</h4>
          <p className="m-0 max-w-md text-sm text-ink-muted">For example, give 20 points to leads that came from your website.</p>
          <div className="mt-2">{add}</div>
        </div>
      ) : (
        <div className="min-w-0 overflow-hidden rounded-surface border border-border-subtle bg-surface">
          <table aria-label="Rules" className="w-full border-collapse text-left text-sm max-md:block">
            <thead className="bg-surface-subtle text-xs font-medium text-ink-muted max-md:sr-only">
              <tr>
                <th scope="col" className="px-4 py-2.5 font-medium">
                  When
                </th>
                <th scope="col" className="px-4 py-2.5 font-medium">
                  Points
                </th>
                <th scope="col" className="px-4 py-2.5 font-medium">
                  Label
                </th>
                <th scope="col" className="px-4 py-2.5 font-medium">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody className="max-md:block">
              {rules.map((rule, place) => {
                const problem = errors[rule.id] ?? problems[rule.id];
                return (
                  <tr
                    key={rule.id}
                    className="border-t border-border-subtle align-top max-md:grid max-md:grid-cols-[minmax(0,1fr)_auto] max-md:gap-x-3 max-md:gap-y-1 max-md:px-4 max-md:py-3 max-md:first:border-t-0"
                  >
                    <td className={cn(cell, "[overflow-wrap:anywhere] max-md:order-3 max-md:col-span-2")}>
                      {describeFilter(rule.condition, usable, nameOf)}
                      {problem && (
                        <span data-problem="" tabIndex={-1} className="mt-1 flex items-start gap-1.5 text-meta text-danger outline-none">
                          <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                          <span>Gives no points: {problem}</span>
                        </span>
                      )}
                    </td>
                    <td className={cn(cell, "font-semibold whitespace-nowrap tabular-nums max-md:order-2")}>{pointsText(rule.points)}</td>
                    <td className={cn(cell, "text-ink-muted [overflow-wrap:anywhere] max-md:order-1 max-md:font-medium max-md:text-ink")}>{rule.label}</td>
                    <td className="px-2 py-1.5 whitespace-nowrap max-md:order-4 max-md:col-span-2 max-md:p-0 md:text-right">
                      <div className="flex items-center md:justify-end">
                      <Button size="sm" variant="ghost" className="max-md:-ml-3 max-md:h-10" aria-label={`Edit ${rule.label}`} onClick={() => onEdit(rule)}>
                        Edit
                      </Button>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon" className="size-8 max-md:size-10" aria-label={`More for ${rule.label}`}>
                            <Ellipsis aria-hidden="true" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem disabled={place === 0} onSelect={() => move(place, -1)}>
                            <ArrowUp aria-hidden="true" />
                            Move up
                          </DropdownMenuItem>
                          <DropdownMenuItem disabled={place === rules.length - 1} onSelect={() => move(place, 1)}>
                            <ArrowDown aria-hidden="true" />
                            Move down
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            className="text-danger"
                            onSelect={() => {
                              onChange(rules.filter((row) => row.id !== rule.id));
                              // The menu's button is gone with its row.
                              requestAnimationFrame(() => document.getElementById("add-rule")?.focus());
                            }}
                          >
                            Remove
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border-subtle px-3 py-2">
            {add}
            <span className="text-meta text-ink-muted">
              {rules.length} of {scoringLimits.rules} rules
            </span>
          </div>
        </div>
      )}
    </section>
  );
}

/** The bands' names and where each starts, with the scores it covers as they are typed. */
export function BandsEditor({ bands, errors, onChange }: { bands: readonly DraftBand[]; errors: ScoringErrors; onChange: (bands: DraftBand[]) => void }) {
  const rising = risingBands(bands);
  const named = rising.map((band) => ({ name: band.name, minimum: wholeNumber(band.minimum) ?? 0 }));
  const set = (id: string, part: Partial<DraftBand>) => onChange(bands.map((band) => (band.id === id ? { ...band, ...part } : band)));
  const rangeOf = (band: DraftBand) => {
    const minimum = wholeNumber(band.minimum);
    const above = rising[rising.indexOf(band) + 1];
    return minimum === null ? "" : bandRange(minimum, above ? (wholeNumber(above.minimum) ?? undefined) : undefined);
  };
  return (
    <section aria-labelledby="bands-title" className="grid max-w-content min-w-0 gap-3">
      <div className="grid gap-0.5">
        <h3 id="bands-title" className="m-0 text-base font-semibold text-ink">
          Bands
        </h3>
        <p className="m-0 text-sm text-ink-muted">Names shown next to the score. A lead gets the highest band its score reaches.</p>
      </div>
      <GroupProblem text={errors.bands} />
      <ul aria-label="Bands" className="m-0 grid list-none gap-3 p-0">
        {bands.map((band, place) => (
          <li key={band.id} className="grid min-w-0 grid-cols-[minmax(0,1fr)_6rem_auto] items-start gap-3 md:grid-cols-[14rem_7rem_minmax(0,1fr)_auto]">
            <FormField
              id={`${band.id}-name`}
              label={`Name of band ${place + 1}`}
              required
              autoComplete="off"
              maxLength={scoringLimits.bandNameLength}
              value={band.name}
              error={errors[`${band.id}.name`]}
              onChange={(event) => set(band.id, { name: event.target.value })}
            />
            <FormField
              id={`${band.id}-minimum`}
              label="Starts at"
              required
              autoComplete="off"
              maxLength={6}
              value={band.minimum}
              error={errors[`${band.id}.minimum`]}
              aria-describedby={`${band.id}-range`}
              onChange={(event) => set(band.id, { minimum: event.target.value })}
            />
            <Button
              variant="ghost"
              size="icon"
              className="mt-6.5 md:order-last"
              aria-label={`Remove band ${band.name || place + 1}`}
              onClick={() => {
                onChange(bands.filter((row) => row.id !== band.id));
                document.getElementById("add-band")?.focus();
              }}
            >
              <X aria-hidden="true" />
            </Button>
            <span id={`${band.id}-range`} className="flex min-w-0 items-center gap-2 text-sm text-ink-muted max-md:col-span-3 max-md:-mt-1 md:mt-6.5 md:min-h-9">
              {band.name.trim() && <Badge tone={bandTone(band.name, named)}>{band.name}</Badge>}
              <span>{rangeOf(band)}</span>
            </span>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-3">
        <Button id="add-band" size="sm" variant="ghost" disabled={bands.length >= scoringLimits.bands} onClick={() => onChange([...bands, { id: newRowId(), name: "", minimum: "" }])}>
          <Plus aria-hidden="true" />
          Add band
        </Button>
        <span className="text-meta text-ink-muted">
          {bands.length} of {scoringLimits.bands} bands
        </span>
      </div>
    </section>
  );
}
