"use client";
import { Settings2 } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useMemo, useState } from "react";
import { ErrorState } from "../../components/shared/error-state";
import { PageHeader } from "../../components/shared/page-header";
import { SelectField } from "../../components/shared/select-field";
import { Toast } from "../../components/shared/toast";
import { Button } from "../../components/ui/button";
import { Skeleton } from "../../components/ui/skeleton";
import { cn } from "../../lib/cn";
import { useMembership, useWorkspaceId, useWorkspaceSettings } from "../tenancy/public";
import type { Stage, StageCategory } from "./api";
import { categoryLabel, salesFailure } from "./labels";
import { CreatePipelineDialog } from "./pipeline-form";
import { NoPipeline } from "./pipeline-settings";
import { usePipelines } from "./queries";

/**
 * Deals (Sales §J). M05-C01 delivers the board's frame: the pipeline selector and one column per active Open stage, plus
 * one Won and one Lost column grouped by category (BR-SAL-028). Deals, their cards and per-stage counts and totals from
 * `getBoard` arrive with M05-C02 and M05-C05; until then no deal exists, so every column shows 0 deals and a zero total.
 * A workspace without a pipeline offers Owners and Admins "Create your pipeline" and tells everyone else whom to ask
 * (AC-SAL-041, D40).
 */
export function DealsBoard() {
  const workspaceId = useWorkspaceId();
  const membership = useMembership(workspaceId);
  const settings = useWorkspaceSettings(workspaceId);
  const canManage = Boolean(membership.data?.permissions.includes("pipelines.manage"));
  const pipelines = usePipelines(workspaceId);
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [creating, setCreating] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const dismiss = useCallback(() => setToast(null), []);
  const failure = salesFailure(pipelines.error);
  const list = pipelines.data ?? [];
  const selected = list.find((p) => p.id === params.get("pipeline")) ?? list[0];
  const columns = useMemo(() => boardColumns(selected?.stages ?? []), [selected]);
  const currency = settings.data?.currency;
  const zero = useMemo(() => (currency ? formatMoney(0, currency) : null), [currency]);

  return (
    <div className="grid min-w-0 grid-cols-1 gap-6">
      <PageHeader
        title="Deals"
        description="Open deals by stage, and deals closed in the last 30 days."
        actions={
          canManage && selected ? (
            <Button asChild>
              <Link href={`/w/${workspaceId}/settings/pipelines`}>
                <Settings2 aria-hidden="true" />
                Manage pipelines
              </Link>
            </Button>
          ) : undefined
        }
      />
      {failure ? (
        <ErrorState message={failure.message} requestId={failure.requestId} onRetry={() => void pipelines.refetch()} />
      ) : !pipelines.data || !membership.data ? (
        <BoardSkeleton />
      ) : !selected ? (
        <NoPipeline canManage={canManage} onCreate={() => setCreating(true)} />
      ) : (
        <div className="grid min-w-0 grid-cols-1 gap-4">
          {list.length > 1 ? (
            <SelectField
              id="board-pipeline"
              label="Pipeline"
              className="md:w-72"
              value={selected.id}
              options={list.map((p) => ({ value: p.id, label: p.name }))}
              onChange={(event) => {
                const next = new URLSearchParams(params);
                next.set("pipeline", event.target.value);
                router.replace(`${pathname}?${next}`);
              }}
            />
          ) : (
            <p className="m-0 flex min-w-0 flex-wrap items-baseline gap-x-2 text-sm">
              <span className="text-ink-muted">Pipeline</span>
              <span className="min-w-0 font-semibold [overflow-wrap:anywhere]">{selected.name}</span>
            </p>
          )}
          {/* Scrolls sideways inside itself only; `relative` keeps visually hidden text clipped to the region. */}
          {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must be reachable by keyboard (WCAG 2.1.1). */}
          <section aria-label={`${selected.name} board`} tabIndex={0} className="relative min-w-0 overflow-x-auto rounded-control pb-3">
            <ol className="m-0 flex min-w-max list-none items-stretch gap-3 p-0">
              {columns.map((column) => (
                <BoardColumn key={column.key} column={column} zero={zero} />
              ))}
            </ol>
          </section>
        </div>
      )}
      {canManage && (
        <CreatePipelineDialog
          open={creating}
          onOpenChange={setCreating}
          onCreated={(pipeline) => setToast(`Pipeline “${pipeline.name}” created.`)}
        />
      )}
      <Toast message={toast} onDismiss={dismiss} />
    </div>
  );
}

type Column = { key: string; category: StageCategory; title: string; probability: number; stageNames: string[] };

/**
 * Board columns in stage order: one per active Open stage; Won and Lost stages are grouped by category into a single
 * column each (BR-SAL-028), placed where the first stage of that category sits. Archived stages have no column (§J).
 */
function boardColumns(stages: readonly Stage[]): Column[] {
  const columns: Column[] = [];
  const closed = new Map<StageCategory, Column>();
  for (const stage of stages) {
    if (stage.archivedAt !== null) continue;
    if (stage.category === "OPEN") {
      columns.push({ key: stage.id, category: "OPEN", title: stage.name, probability: stage.probability, stageNames: [stage.name] });
      continue;
    }
    const group = closed.get(stage.category);
    if (group) {
      group.stageNames.push(stage.name);
      group.title = categoryLabel[stage.category];
      continue;
    }
    const column: Column = { key: stage.category, category: stage.category, title: stage.name, probability: stage.probability, stageNames: [stage.name] };
    closed.set(stage.category, column);
    columns.push(column);
  }
  return columns;
}

const emptyText: Record<StageCategory, string> = {
  OPEN: "No deals in this stage",
  WON: "No deals won in the last 30 days",
  LOST: "No deals lost in the last 30 days",
};

const accent: Record<StageCategory, string> = {
  OPEN: "border-t-border-subtle",
  WON: "border-t-success",
  LOST: "border-t-danger",
};

const categoryText: Record<StageCategory, string> = { OPEN: "text-ink-muted", WON: "text-success", LOST: "text-danger" };

function BoardColumn({ column, zero }: { column: Column; zero: string | null }) {
  const grouped = column.stageNames.length > 1;
  return (
    <li className={cn("flex w-64 shrink-0 flex-col rounded-control border border-t-2 border-border-subtle bg-surface-subtle", accent[column.category])}>
      <header className="grid gap-1 border-b border-border-subtle p-3">
        <div className="flex items-start justify-between gap-2">
          <h2 className="m-0 min-w-0 text-sm font-semibold text-ink [overflow-wrap:anywhere]">{column.title}</h2>
          <span className="shrink-0 rounded-full border border-border-subtle bg-surface px-2 text-xs font-medium text-ink-muted tabular-nums">
            0<span className="sr-only"> deals</span>
          </span>
        </div>
        <div className="flex items-center justify-between gap-2 text-xs text-ink-muted">
          <span className="flex min-w-0 items-center gap-2">
            {/* The category in words when the title does not already say it (colour is never the only cue). */}
            {column.category !== "OPEN" && column.title !== categoryLabel[column.category] && (
              <span className={cn("font-medium", categoryText[column.category])}>{categoryLabel[column.category]}</span>
            )}
            <span className="tabular-nums">
              <span className="sr-only">Win probability </span>
              {column.probability} %
            </span>
          </span>
          {zero && (
            <span className="shrink-0 font-medium text-ink tabular-nums">
              <span className="sr-only">Total </span>
              {zero}
            </span>
          )}
        </div>
        {grouped && <p className="m-0 text-xs text-ink-muted [overflow-wrap:anywhere]">Stages: {column.stageNames.join(", ")}</p>}
      </header>
      <div className="min-h-80 flex-1 p-2">
        <p className="m-0 rounded-control border border-dashed border-border-subtle px-3 py-6 text-center text-xs text-ink-subtle">
          {emptyText[column.category]}
        </p>
      </div>
    </li>
  );
}

function formatMoney(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(amount);
  } catch {
    return `${amount} ${currency}`;
  }
}

/** Shaped like the board: the pipeline line, then columns with a header and an empty body. */
function BoardSkeleton() {
  return (
    <div className="grid min-w-0 grid-cols-1 gap-4" role="status" aria-label="Loading the board">
      <Skeleton className="h-5 w-48" />
      <div className="flex gap-3 overflow-hidden">
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} aria-hidden="true" className="grid w-64 shrink-0 content-start gap-3 rounded-control border border-border-subtle p-3">
            <Skeleton className="h-4 w-28" />
            <Skeleton className="h-3 w-20" />
            <Skeleton className="h-16 w-full" />
            <div className="h-60" />
          </div>
        ))}
      </div>
    </div>
  );
}
