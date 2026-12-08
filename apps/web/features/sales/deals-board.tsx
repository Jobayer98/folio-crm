"use client";
import { Columns3, List, Plus, Settings2 } from "lucide-react";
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
import { DealFormDialog } from "./deal-form";
import { DealsList } from "./deals-list";
import { CreatePipelineDialog } from "./pipeline-form";
import { NoPipeline } from "./pipeline-settings";
import { usePipelines } from "./queries";

type View = "list" | "board";

/**
 * Deals (Sales §J): the list view (M05-C02) and the board (frame from M05-C01), switched in the URL (`?view=board`).
 * The list is the default view until the board's cards, counts and totals from `getBoard` arrive with M05-C05; until then
 * the board shows its columns with 0 deals and a zero total. "New deal" opens the deal form for members who may create
 * deals and goes to the new deal. A workspace without a pipeline offers Owners and Admins "Create your pipeline" and
 * tells everyone else whom to ask (AC-SAL-041, D40).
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
  const view: View = params.get("view") === "board" ? "board" : "list";
  const [creating, setCreating] = useState(false);
  const [creatingDeal, setCreatingDeal] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const dismiss = useCallback(() => setToast(null), []);
  const failure = salesFailure(pipelines.error);
  const list = pipelines.data ?? [];
  const selected = list.find((p) => p.id === params.get("pipeline")) ?? list[0];
  const columns = useMemo(() => boardColumns(selected?.stages ?? []), [selected]);
  const currency = settings.data?.currency;
  const zero = useMemo(() => (currency ? formatMoney(0, currency) : null), [currency]);
  // BR-SAL-014, BR-SAL-027: a deal starts in an active Open stage, so "New deal" needs one.
  const startable = useMemo(
    () => (pipelines.data ?? []).filter((p) => p.stages.some((s) => s.category === "OPEN" && s.archivedAt === null)),
    [pipelines.data],
  );
  const canCreateDeal = Boolean(membership.data?.permissions.includes("deals.create")) && startable.length > 0;

  return (
    <div className="grid min-w-0 grid-cols-1 gap-6">
      <PageHeader
        title="Deals"
        description={view === "board" ? "Open deals by stage, and deals closed in the last 30 days." : "Every deal you can see."}
        actions={
          selected && (canManage || canCreateDeal) ? (
            <>
              {canManage && (
                <Button asChild>
                  <Link href={`/w/${workspaceId}/settings/pipelines`}>
                    <Settings2 aria-hidden="true" />
                    Manage pipelines
                  </Link>
                </Button>
              )}
              {canCreateDeal && (
                <Button variant="primary" onClick={() => setCreatingDeal(true)}>
                  <Plus aria-hidden="true" />
                  New deal
                </Button>
              )}
            </>
          ) : undefined
        }
      />
      {failure ? (
        <ErrorState message={failure.message} requestId={failure.requestId} onRetry={() => void pipelines.refetch()} />
      ) : !pipelines.data || !membership.data || !settings.data ? (
        <BoardSkeleton />
      ) : !selected ? (
        <NoPipeline canManage={canManage} onCreate={() => setCreating(true)} />
      ) : view === "list" ? (
        <div className="grid min-w-0 grid-cols-1 gap-4">
          <ViewSwitch view={view} pathname={pathname} />
          <DealsList
            workspaceId={workspaceId}
            me={membership.data}
            currency={settings.data.currency}
            pipelines={list}
            canCreate={canCreateDeal}
            onCreate={() => setCreatingDeal(true)}
          />
        </div>
      ) : (
        <div className="grid min-w-0 grid-cols-1 gap-4">
          <ViewSwitch view={view} pathname={pathname} />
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
      {canCreateDeal && (
        <DealFormDialog
          workspaceId={workspaceId}
          pipelines={startable}
          defaultPipelineId={view === "board" ? selected?.id : undefined}
          open={creatingDeal}
          onOpenChange={setCreatingDeal}
          onSaved={(deal) => router.push(`/w/${workspaceId}/deals/${deal.id}?created=1`)}
        />
      )}
      <Toast message={toast} onDismiss={dismiss} />
    </div>
  );
}

/** List or board, as links so each view has its own URL; the current one is marked for assistive technology. */
function ViewSwitch({ view, pathname }: { view: View; pathname: string }) {
  const item = (target: View, label: string, Icon: typeof List) => (
    <Link
      href={target === "board" ? `${pathname}?view=board` : pathname}
      aria-current={view === target ? "page" : undefined}
      className={cn(
        "inline-flex h-(--control-height) items-center gap-1.5 bg-surface px-3.5 text-sm font-medium text-ink-muted no-underline hover:text-ink",
        target === "board" && "border-l border-border-subtle",
        view === target && "bg-action-tint text-action hover:text-action",
      )}
    >
      <Icon className="size-4" aria-hidden="true" />
      {label}
    </Link>
  );
  return (
    <nav aria-label="Deal views" className="inline-flex w-fit overflow-hidden rounded-control border border-border">
      {item("list", "List", List)}
      {item("board", "Board", Columns3)}
    </nav>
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
