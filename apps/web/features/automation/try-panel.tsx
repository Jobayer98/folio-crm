"use client";
import { scheduleKinds, type RuleEntity } from "@folio/contracts/automation";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { ComboboxField, type ComboboxOption } from "../../components/shared/combobox-field";
import { ErrorState } from "../../components/shared/error-state";
import { LoadingStatus } from "../../components/shared/loading-status";
import { TextSkeleton } from "../../components/shared/skeletons";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { formatDay, searchRecords } from "../engagement/public";
import { ApiFailure, failureMessage, failureReference, useSession, useWorkspaceId } from "../tenancy/public";
import { automationApi, recordKinds, type DryRun, type RuleBody } from "./api";
import { codeText } from "./labels";

const outcomes = {
  WOULD_DO: { label: "Would do", tone: "success" },
  NO_CHANGE: { label: "No change", tone: "neutral" },
  WOULD_FAIL: { label: "Would fail", tone: "danger" },
  NOT_REACHED: { label: "Not reached", tone: "neutral" },
} as const;

type Step = DryRun["steps"][number];

/**
 * Tries the rule, as it is on the page, on one record. `body` gives the rule or null after marking what is wrong with
 * it; `refuse` shows on the page what only the server could find.
 */
export function TryPanel({
  entity,
  kind,
  content,
  zone,
  body,
  refuse,
  describe,
}: {
  entity: RuleEntity;
  kind: string;
  /** The rule's content: a result for another content is out of date. */
  content: string;
  zone: string;
  body: () => RuleBody | null;
  refuse: (details: Record<string, string>) => void;
  /** A step in words, such as "Add a tag: Web lead". */
  describe: (index: number) => string;
}) {
  const workspaceId = useWorkspaceId();
  const { identity } = useSession();
  const { noun, type } = recordKinds[entity];
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [chosen, setChosen] = useState<ComboboxOption | null>(null);
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(query.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [query]);
  const found = useQuery({
    queryKey: ["identity", identity.id, "workspace", workspaceId, type, "try", search],
    queryFn: ({ signal }) => searchRecords(workspaceId, type, search, signal),
  });
  const attempt = useMutation({
    mutationFn: async (input: { recordId: string; body: RuleBody; content: string }) => ({
      content: input.content,
      result: await automationApi.dryRun(workspaceId, input.recordId, input.body),
      // What the steps said when it was tried: the page may change under the answer.
      steps: input.body.steps.map((_, index) => describe(index)),
    }),
    onError: (error) => {
      if (error instanceof ApiFailure && error.code === "RULE_INVALID") refuse(error.details);
    },
  });
  const run = () => {
    if (!chosen) return;
    const rule = body();
    if (rule) attempt.mutate({ recordId: chosen.value, body: rule, content });
  };
  const options = found.data ?? [];
  const tried = attempt.data?.content === content ? attempt.data : null;
  const located = attempt.error instanceof ApiFailure && attempt.error.code === "RULE_INVALID";
  return (
    <section aria-labelledby="try-title" className="grid min-w-0 gap-4 rounded-surface border border-border-subtle bg-surface p-5">
      <div className="grid gap-0.5">
        <h3 id="try-title" className="m-0 text-base font-semibold text-ink">
          Try on a {noun}
        </h3>
        <p className="m-0 text-sm text-ink-muted">Shows what the rule would do, as it is on this page. Nothing is changed.</p>
      </div>
      <ComboboxField
        id="try-record"
        label={noun.charAt(0).toUpperCase() + noun.slice(1)}
        value={chosen?.value ?? ""}
        selectedLabel={chosen?.label}
        options={options}
        onQueryChange={setQuery}
        loading={found.isPending || query.trim() !== search}
        placeholder={`Choose a ${noun}`}
        searchPlaceholder="Search"
        emptyText={found.isError ? "The records could not be loaded." : `No ${noun} matches.`}
        onChange={(value) => {
          setChosen(options.find((option) => option.value === value) ?? null);
          attempt.reset();
        }}
      />
      {found.isError && <ErrorState message={failureMessage(found.error)} requestId={failureReference(found.error)} onRetry={() => void found.refetch()} />}
      <Button className="justify-self-start" disabled={!chosen} pending={attempt.isPending} pendingLabel="Trying…" onClick={run}>
        Try it
      </Button>
      <div aria-live="polite" className="grid min-w-0 gap-3 empty:hidden">
        {attempt.isPending && (
          <div aria-busy="true" className="grid gap-2">
            <LoadingStatus label="Trying the rule" />
            <TextSkeleton className="w-32" />
            <TextSkeleton className="w-48" />
          </div>
        )}
        {!attempt.isPending && attempt.data && !tried && <p className="m-0 text-sm text-ink-muted">The rule changed since. Try it again to see what it would do now.</p>}
        {tried && !attempt.isPending && (
          <>
            <p className="m-0 text-sm text-ink">
              {tried.result.matches ? (
                <>
                  <strong className="font-semibold">{tried.result.recordName}</strong> meets the condition.
                </>
              ) : (
                <>
                  <strong className="font-semibold">{tried.result.recordName}</strong> doesn't meet the condition, so the rule would do nothing. If it did:
                </>
              )}
            </p>
            <ol aria-label="What each step would do" className="m-0 grid list-none gap-3 p-0">
              {tried.result.steps.map((step) => (
                <li key={step.index} className="grid min-w-0 gap-1 border-t border-border-subtle pt-3 text-sm">
                  <span className="flex min-w-0 items-start justify-between gap-2">
                    <span className="min-w-0 font-medium text-ink [overflow-wrap:anywhere]">
                      {step.index + 1}. {tried.steps[step.index]}
                    </span>
                    <Badge tone={outcomes[step.outcome].tone}>{outcomes[step.outcome].label}</Badge>
                  </span>
                  <StepNote step={step} zone={zone} />
                </li>
              ))}
            </ol>
          </>
        )}
      </div>
      {attempt.isError && !located && <ErrorState message={failureMessage(attempt.error)} requestId={failureReference(attempt.error)} />}
      {scheduleKinds.some((one) => one === kind) && <p className="m-0 text-meta text-ink-muted">Whether today is the day isn't checked here, only the condition and the steps.</p>}
    </section>
  );
}

/** Who a step is for, when it is due and what it says, or why it would fail. */
function StepNote({ step, zone }: { step: Step; zone: string }) {
  if (step.code) return <span className="text-danger">{codeText(step.code)}</span>;
  const facts = [step.people.length > 0 && `For ${step.people.join(", ")}`, step.dueAt && `Due ${formatDay(step.dueAt, zone)}`].filter(Boolean).join(" · ");
  if (!facts && !step.subject && !step.text) return null;
  return (
    <span className="grid min-w-0 gap-1 text-ink-muted [overflow-wrap:anywhere]">
      {facts}
      {step.subject && <span>“{step.subject}”</span>}
      {step.text && <span className="line-clamp-4 whitespace-pre-line">{step.text}</span>}
    </span>
  );
}
