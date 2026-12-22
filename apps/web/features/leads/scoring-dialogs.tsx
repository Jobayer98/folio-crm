"use client";
import { leadName } from "@folio/contracts/leads";
import { scoreFields, scoringLimits, type ScoringModelDraft } from "@folio/contracts/scoring";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { ComboboxField, type ComboboxOption } from "../../components/shared/combobox-field";
import { ErrorState } from "../../components/shared/error-state";
import { FormField } from "../../components/shared/form-field";
import { LoadingStatus } from "../../components/shared/loading-status";
import { TextSkeleton } from "../../components/shared/skeletons";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "../../components/ui/dialog";
import { ConditionEditor, parseFilter, type FilterGroup } from "../analytics/public";
import { failureMessage, failureReference, useSession, useWorkspaceId } from "../tenancy/public";
import { leadsApi, scoringApi, type Lead } from "./api";
import { defaultFilters } from "./filters";
import { ScoreReasons, bandTone, scoreText } from "./score-badge";
import { wholeNumber, type DraftRule } from "./scoring-draft";

/** Adds or edits one rule: what it is called, its points, and the condition a lead must meet. */
export function RuleDialog({
  rule,
  members,
  membersLoading,
  onClose,
  onDone,
}: {
  /** Null for a new rule. */
  rule: DraftRule | null;
  members: readonly ComboboxOption[];
  membersLoading: boolean;
  onClose: () => void;
  onDone: (rule: Omit<DraftRule, "id">) => void;
}) {
  const workspaceId = useWorkspaceId();
  const [opened] = useState({ label: rule?.label ?? "", points: rule ? String(rule.points) : "" });
  const [label, setLabel] = useState(opened.label);
  const [points, setPoints] = useState(opened.points);
  const [errors, setErrors] = useState<{ label?: string; points?: string }>({});
  const check = () => {
    const number = wholeNumber(points);
    const found: typeof errors = {};
    if (!label.trim()) found.label = "Enter a label.";
    if (number === null || Math.abs(number) > scoringLimits.points) {
      found.points = `Enter a whole number from −${scoringLimits.points} to ${scoringLimits.points}.`;
    }
    setErrors(found);
    const first = found.label ? "rule-label" : found.points ? "rule-points" : null;
    if (first) requestAnimationFrame(() => document.getElementById(first)?.focus());
    return first === null;
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        title={rule ? "Edit rule" : "New rule"}
        description="A lead that meets the conditions gets the points. Rules take effect when you save the page."
        className="md:w-[min(52rem,calc(100vw-2rem))]"
        unsaved={label !== opened.label || points !== opened.points}
      >
        <ConditionEditor
          workspaceId={workspaceId}
          entity="leads"
          value={rule ? JSON.stringify(rule.condition) : ""}
          exclude={scoreFields}
          members={members}
          membersLoading={membersLoading}
          submitLabel={rule ? "Update rule" : "Add rule"}
          check={check}
          onApply={(condition) => onDone({ label: label.trim(), points: wholeNumber(points) ?? 0, condition: parseFilter(condition) as FilterGroup })}
        >
          <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_14rem]">
            <FormField
              id="rule-label"
              label="Label"
              required
              autoComplete="off"
              maxLength={scoringLimits.labelLength}
              value={label}
              error={errors.label}
              hint="Shown on the lead, for example “Asked us directly”."
              onChange={(event) => setLabel(event.target.value)}
            />
            <FormField
              id="rule-points"
              label="Points"
              required
              autoComplete="off"
              maxLength={5}
              value={points}
              error={errors.points}
              hint="Use a minus to take points off."
              onChange={(event) => setPoints(event.target.value)}
            />
          </div>
        </ConditionEditor>
      </DialogContent>
    </Dialog>
  );
}

const leadOption = (lead: Lead): ComboboxOption => ({
  value: lead.id,
  label: leadName(lead),
  ...(lead.companyName && (lead.firstName || lead.lastName) ? { detail: lead.companyName } : {}),
});

/** Shows what the rules, saved or not, would make of one lead. */
export function TryDialog({ model, onClose }: { model: ScoringModelDraft; onClose: () => void }) {
  const workspaceId = useWorkspaceId();
  const { identity } = useSession();
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [chosen, setChosen] = useState<ComboboxOption | null>(null);
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(query.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [query]);
  const found = useQuery({
    queryKey: ["identity", identity.id, "workspace", workspaceId, "leads", "try", search],
    queryFn: ({ signal }) => leadsApi.list(workspaceId, { ...defaultFilters, q: search }, signal),
  });
  const attempt = useMutation({
    mutationFn: (leadId: string) => scoringApi.test(workspaceId, leadId, { rules: model.rules.map((rule) => ({ ...rule, condition: { ...rule.condition } })), bands: model.bands }),
  });
  const options = (found.data?.data ?? []).map(leadOption);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent title="Try the rules on a lead" description="Uses the rules as they are on the page now. Nothing is saved.">
        <ComboboxField
          id="try-lead"
          label="Lead"
          value={chosen?.value ?? ""}
          selectedLabel={chosen?.label}
          options={options}
          onQueryChange={setQuery}
          loading={found.isPending || query.trim() !== search}
          placeholder="Choose a lead"
          searchPlaceholder="Search name, company or email"
          emptyText={found.isError ? "Leads could not be loaded." : "No lead matches."}
          onChange={(value) => {
            setChosen(options.find((option) => option.value === value) ?? null);
            attempt.mutate(value);
          }}
        />
        {found.isError && <ErrorState message={failureMessage(found.error)} requestId={failureReference(found.error)} onRetry={() => void found.refetch()} />}
        <div aria-live="polite" className="grid min-w-0 gap-3 empty:hidden">
          {attempt.isPending && (
            <div aria-busy="true">
              <LoadingStatus label="Working out the score" />
              <TextSkeleton className="w-24" />
            </div>
          )}
          {attempt.data && (
            <>
              <p className="m-0 flex items-center gap-2 text-sm">
                <span className="text-ink-muted">Score</span>
                <strong className="text-lg font-semibold tabular-nums">{scoreText(attempt.data.score)}</strong>
                {attempt.data.band ? <Badge tone={bandTone(attempt.data.band, model.bands)}>{attempt.data.band}</Badge> : <span className="text-ink-muted">No band</span>}
              </p>
              <ScoreReasons reasons={attempt.data.breakdown} />
            </>
          )}
        </div>
        {attempt.isError && (
          <ErrorState message={failureMessage(attempt.error)} requestId={failureReference(attempt.error)} onRetry={() => chosen && attempt.mutate(chosen.value)} />
        )}
        <DialogFooter>
          <DialogClose asChild>
            <Button>Close</Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
