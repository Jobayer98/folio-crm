"use client";
import type { ScoringModelDraft } from "@folio/contracts/scoring";
import { TriangleAlert } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { LoadingStatus } from "../../components/shared/loading-status";
import { PageHeader } from "../../components/shared/page-header";
import { TableSkeleton, TextSkeleton } from "../../components/shared/skeletons";
import { Toast } from "../../components/shared/toast";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { useFocusRefused } from "../../lib/focus";
import { useFields, type FieldDescriptor } from "../analytics/public";
import { useOwnerOptions } from "../customers/public";
import { formatDay } from "../engagement/public";
import { ApiFailure, failureMessage, failureReference, failureScope, useMembership, useWorkspaceId, useWorkspaceSettings } from "../tenancy/public";
import { scoringApi, type ScoringModel, type ScoringModelInput, type ScoringModelState } from "./api";
import { useScoring, useScoringCommand, useScoringVersions } from "./queries";
import { RuleDialog, TryDialog } from "./scoring-dialogs";
import { contentOf, draftOf, errorsOf, modelOf, newRowId, type DraftRule, type ScoringDraft, type ScoringErrors } from "./scoring-draft";
import { BandsEditor, RulesEditor } from "./scoring-editors";

export const scoringDescription = "Points for what makes a lead worth calling first. Every lead shows its score and why.";

const columns = [{ label: "When" }, { label: "Points" }, { label: "Label", className: "hidden md:table-cell" }] as const;

export function ScoringSkeleton() {
  return (
    <div className="grid min-w-0 gap-8" aria-hidden="true">
      <section className="grid min-w-0 gap-3">
        <h3 className="m-0 text-base font-semibold text-ink">Rules</h3>
        <TableSkeleton columns={columns} actions rows={3} />
      </section>
      <section className="grid min-w-0 gap-3">
        <h3 className="m-0 text-base font-semibold text-ink">Bands</h3>
        {["w-64", "w-56", "w-60"].map((width) => (
          <TextSkeleton key={width} line="h-7" className={width} />
        ))}
      </section>
    </div>
  );
}

/** Settings → Lead scoring: the rules, the bands, a try on one lead, and earlier versions. */
export function ScoringSettings() {
  const workspaceId = useWorkspaceId();
  const membership = useMembership(workspaceId);
  const allowed = Boolean(membership.data?.permissions.includes("scoring.manage"));
  const settings = useWorkspaceSettings(workspaceId);
  const scoring = useScoring(workspaceId, allowed);
  const fields = useFields(workspaceId, "leads", allowed, true);

  if (membership.data && !allowed) {
    return (
      <div className="grid max-w-content justify-items-center gap-2 rounded-surface border border-border-subtle bg-surface px-6 py-10 text-center">
        <h1 className="m-0 text-base font-semibold text-ink">Page not found</h1>
        <p className="m-0 text-sm text-ink-muted">The address may be mistyped, or you don't have access to this page.</p>
      </div>
    );
  }
  const failed = [membership, settings, scoring, fields].find((query) => failureScope(query) === "load");
  if (failed || !scoring.data || !fields.data || !settings.data) {
    return (
      <div className="grid min-w-0 gap-6">
        <PageHeader level={2} title="Lead scoring" description={scoringDescription} />
        {failed ? (
          <ErrorState message={failureMessage(failed.error)} requestId={failureReference(failed.error)} onRetry={() => void failed.refetch()} />
        ) : (
          <div aria-busy="true">
            <LoadingStatus label="Loading the scoring rules" />
            <ScoringSkeleton />
          </div>
        )}
      </div>
    );
  }
  return (
    <div className="grid min-w-0 gap-6">
      <Editor
        state={scoring.data}
        fields={fields.data}
        zone={settings.data.timezone}
        stale={failureScope(scoring) === "refresh" && <RefreshFailure requestId={failureReference(scoring.error)} onRetry={() => void scoring.refetch()} />}
      />
    </div>
  );
}

interface Editing {
  /** The latest version when the draft was started: a later one means someone else saved. */
  from: number;
  draft: ScoringDraft;
}

function Editor({ state, fields, zone, stale }: { state: ScoringModelState; fields: FieldDescriptor[]; zone: string; stale: ReactNode }) {
  const workspaceId = useWorkspaceId();
  const owners = useOwnerOptions(workspaceId);
  const active = state.models.find((model) => model.status === "ACTIVE");
  const waiting = state.models.find((model) => model.status === "DRAFT");
  const source = waiting ?? active;
  const sourceVersion = source?.version;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a version's content never changes, while its progress does
  const saved = useMemo(() => draftOf(source), [sourceVersion]);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [errors, setErrors] = useState<ScoringErrors>({});
  const [ruleDialog, setRuleDialog] = useState<{ rule: DraftRule | null } | null>(null);
  const [trying, setTrying] = useState<ScoringModelDraft | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const dismiss = useCallback(() => setToast(null), []);

  const draft = editing?.draft ?? saved;
  const dirty = editing !== null && contentOf(editing.draft) !== contentOf(saved);
  const activate = useScoringCommand(workspaceId, (version: number) => scoringApi.activate(workspaceId, version));
  const save = useScoringCommand(workspaceId, async (model: ScoringModelInput) => {
    const { version } = await scoringApi.save(workspaceId, editing?.from ?? state.latestVersion, model);
    // The rules are stored by now: when only starting them fails, the page goes on from the stored version.
    try {
      return { started: await scoringApi.activate(workspaceId, version), failure: null };
    } catch (failure) {
      return { started: null, failure };
    }
  });
  const busy = save.isPending || activate.isPending;
  const overtaken = dirty && editing.from !== state.latestVersion && !busy;

  const change = (part: Partial<ScoringDraft>) => {
    setEditing((previous) => ({ from: previous?.from ?? state.latestVersion, draft: { ...(previous?.draft ?? saved), ...part } }));
    // A message goes with the change that answers it; the next save checks everything again.
    setErrors({});
    save.reset();
  };
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const focusRefused = useFocusRefused(busy, () => document.querySelector<HTMLElement>('#scoring-editor [aria-invalid="true"], #scoring-editor [data-problem]'));
  const refuse = (found: ScoringErrors) => {
    setErrors(found);
    focusRefused();
  };
  /** The model as typed, or null after marking what is wrong with it. */
  const checked = () => {
    const result = modelOf(draft, fields);
    if ("model" in result) return result.model;
    refuse(result.errors);
    return null;
  };
  const started = (model: ScoringModel) => {
    const total = model.rescoring?.total ?? 0;
    setToast(`Version ${model.version} is in use. Rescoring ${total.toLocaleString("en")} ${total === 1 ? "lead" : "leads"}.`);
  };
  const submit = () => {
    const model = checked();
    if (!model) return;
    activate.reset();
    save.mutate(
      { rules: model.rules.map((rule) => ({ ...rule, condition: { ...rule.condition } })), bands: model.bands },
      {
        onSuccess: (result) => {
          setEditing(null);
          setErrors({});
          if (result.started) started(result.started);
        },
        onError: (error) => {
          if (error instanceof ApiFailure && error.code === "MODEL_INVALID") refuse(errorsOf(error.details, draft));
        },
      },
    );
  };
  const use = (version: number) => {
    save.reset();
    activate.mutate(version, { onSuccess: started });
  };

  const nameOf = (field: FieldDescriptor, value: string) =>
    field.type === "membership" ? owners.options.find((option) => option.value === value)?.label.split(" · ")[0] : undefined;
  const failure = (Object.keys(errors).length === 0 && !overtaken && save.error) || activate.error || (activate.isSuccess ? null : save.data?.failure);
  const progress = active?.rescoring && !active.rescoring.done ? active.rescoring : null;

  return (
    <>
      <PageHeader
        level={2}
        title="Lead scoring"
        description={scoringDescription}
        actions={
          <>
            <Button
              disabled={draft.rules.length === 0 || busy}
              onClick={() => {
                const model = checked();
                if (model) setTrying(model);
              }}
            >
              Try on a lead
            </Button>
            <Button variant="primary" disabled={!dirty || overtaken || activate.isPending} pending={save.isPending} pendingLabel="Saving…" onClick={submit}>
              Save and rescore
            </Button>
          </>
        }
      />
      {stale}
      {dirty && !overtaken && (
        <p role="status" className="m-0 -mt-3 text-sm text-ink-muted">
          You have unsaved changes.
        </p>
      )}
      {overtaken && (
        <Notice>
          Someone saved version {state.latestVersion} while you were editing. Load it to go on; your unsaved changes will be lost.
          <Button
            size="sm"
            onClick={() => {
              setEditing(null);
              setErrors({});
              save.reset();
            }}
          >
            Load the latest version
          </Button>
        </Notice>
      )}
      {failure && <ErrorState message={failureMessage(failure)} requestId={failureReference(failure)} />}
      {waiting && !dirty && !save.isPending && (
        <Notice>
          Version {waiting.version} is saved but not in use. {active ? `Leads are still scored by version ${active.version}.` : "Leads are not scored yet."}
          <Button size="sm" pending={activate.isPending && activate.variables === waiting.version} pendingLabel="Starting…" disabled={busy} onClick={() => use(waiting.version)}>
            Start using it
          </Button>
        </Notice>
      )}
      {source?.needsAttention && !dirty && (
        <Notice>A rule uses something that is no longer available, so it gives no points. The other rules still count. Edit or remove the marked rule.</Notice>
      )}
      {progress && <Progress {...progress} />}

      <fieldset id="scoring-editor" disabled={busy} className="m-0 grid min-w-0 gap-8 border-0 p-0">
        <legend className="sr-only">Scoring rules and bands</legend>
        <RulesEditor
          draft={draft}
          fields={fields}
          errors={errors}
          nameOf={nameOf}
          note={active ? `Version ${active.version}, in use since ${formatDay(active.activatedAt ?? active.createdAt, zone)}. ` : ""}
          onEdit={(rule) => setRuleDialog({ rule })}
          onChange={(rules) => change({ rules })}
        />
        <BandsEditor bands={draft.bands} errors={errors} onChange={(bands) => change({ bands })} />
      </fieldset>
      {state.latestVersion > 1 && <Versions zone={zone} disabled={busy || dirty} pending={activate.isPending ? activate.variables : undefined} onUse={use} />}

      {ruleDialog && (
        <RuleDialog
          rule={ruleDialog.rule}
          members={owners.options}
          membersLoading={!owners.ready}
          onClose={() => setRuleDialog(null)}
          onDone={(next) => {
            const { rule } = ruleDialog;
            change({ rules: rule ? draft.rules.map((row) => (row.id === rule.id ? { ...next, id: rule.id } : row)) : [...draft.rules, { ...next, id: newRowId() }] });
            setRuleDialog(null);
          }}
        />
      )}
      {trying && <TryDialog model={trying} onClose={() => setTrying(null)} />}
      <Toast message={toast} onDismiss={dismiss} />
    </>
  );
}

function Notice({ children }: { children: ReactNode }) {
  return (
    <div role="status" className="flex items-start gap-3 rounded-surface border border-warning/30 bg-warning-tint px-4 py-3 text-sm text-ink">
      <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">{children}</div>
    </div>
  );
}

function Progress({ scored, total }: { scored: number; total: number }) {
  const percent = total === 0 ? 0 : Math.min(100, Math.round((scored / total) * 100));
  return (
    <div className="grid gap-2 rounded-surface border border-border-subtle bg-surface px-4 py-3 text-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <span className="font-medium text-ink">Rescoring leads</span>
        <span className="tabular-nums text-ink-muted">
          {scored.toLocaleString("en")} of {total.toLocaleString("en")}
        </span>
      </div>
      <div role="progressbar" aria-label="Leads rescored" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} className="h-1.5 overflow-hidden rounded-full bg-surface-muted">
        <div className="h-full rounded-full bg-action transition-[width] duration-(--motion-base) motion-reduce:transition-none" style={{ width: `${percent}%` }} />
      </div>
      <span className="text-ink-muted">You can leave this page. Leads show their old score until their turn.</span>
    </div>
  );
}

const versionStatus = {
  ACTIVE: { label: "In use", tone: "success" },
  DRAFT: { label: "Not used", tone: "neutral" },
  SUPERSEDED: { label: "Replaced", tone: "neutral" },
} as const;

function Versions({ zone, disabled, pending, onUse }: { zone: string; disabled: boolean; pending: number | undefined; onUse: (version: number) => void }) {
  const workspaceId = useWorkspaceId();
  const versions = useScoringVersions(workspaceId);
  const rows = versions.data?.pages.flatMap((page) => page.data) ?? [];
  return (
    <section aria-labelledby="versions-title" className="grid max-w-content min-w-0 gap-3">
      <div className="grid gap-0.5">
        <h3 id="versions-title" className="m-0 text-base font-semibold text-ink">
          Versions
        </h3>
        <p className="m-0 text-sm text-ink-muted">Every save is kept. Using an earlier version again rescores all leads.</p>
      </div>
      {failureScope(versions) === "refresh" && <RefreshFailure requestId={failureReference(versions.error)} onRetry={() => void versions.refetch()} />}
      {failureScope(versions) === "load" ? (
        <ErrorState message={failureMessage(versions.error)} requestId={failureReference(versions.error)} onRetry={() => void versions.refetch()} />
      ) : versions.isPending ? (
        <div aria-busy="true" className="grid gap-2">
          <LoadingStatus label="Loading versions" />
          <TextSkeleton line="h-7" className="w-full" />
          <TextSkeleton line="h-7" className="w-full" />
        </div>
      ) : (
        <ul aria-label="Versions" className="m-0 grid list-none overflow-hidden rounded-surface border border-border-subtle bg-surface p-0 text-sm">
          {rows.map((model) => (
            <li key={model.version} className="flex min-h-14 flex-wrap items-center gap-x-3 gap-y-1 border-t border-border-subtle px-4 py-2 first:border-t-0">
              <span className="font-medium text-ink">Version {model.version}</span>
              <Badge tone={versionStatus[model.status].tone}>{versionStatus[model.status].label}</Badge>
              <span className="min-w-0 flex-1 basis-48 text-ink-muted [overflow-wrap:anywhere]">
                {model.rules.length} {model.rules.length === 1 ? "rule" : "rules"} · Saved {formatDay(model.createdAt, zone)} by {model.createdByName}
              </span>
              {model.status !== "ACTIVE" && (
                <Button size="sm" disabled={disabled} pending={pending === model.version} pendingLabel="Starting…" aria-label={`Use version ${model.version}`} onClick={() => onUse(model.version)}>
                  Use
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {versions.hasNextPage && (
        <div>
          <Button size="sm" pending={versions.isFetchingNextPage} pendingLabel="Loading…" onClick={() => void versions.fetchNextPage()}>
            Show older versions
          </Button>
        </div>
      )}
    </section>
  );
}
