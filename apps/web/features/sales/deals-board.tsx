"use client";
import { Columns3, List, Plus, Settings2 } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useMemo, useState } from "react";
import { LoadingStatus } from "../../components/shared/loading-status";
import { ErrorState } from "../../components/shared/error-state";
import { PageHeader } from "../../components/shared/page-header";
import { ComboboxField } from "../../components/shared/combobox-field";
import { SelectField } from "../../components/shared/select-field";
import { Toast } from "../../components/shared/toast";
import { Button } from "../../components/ui/button";
import { Skeleton } from "../../components/ui/skeleton";
import { cn } from "../../lib/cn";
import { useOwnerOptions } from "../customers/public";
import { useMembership, useWorkspaceId, useWorkspaceSettings } from "../tenancy/public";
import { salesFailure } from "./labels";
import { DealFormDialog } from "./deal-form";
import { DealsList } from "./deals-list";
import { CreatePipelineDialog } from "./pipeline-form";
import { NoPipeline } from "./pipeline-settings";
import { usePipelines } from "./queries";

type View = "list" | "board";

// The board is loaded only when it is shown; its skeleton stands in meanwhile.
const BoardView = dynamic(() => import("./board-view"), { ssr: false, loading: () => <BoardSkeleton /> });

/**
 * Deals: the list view and the board, switched in the URL (`?view=board`, with `pipeline` and `owner`). The board shows
 * each column's visible deals, counts and totals and moves cards; it is loaded only when shown. The list stays the
 * default view. "New deal" opens the deal form for members who may create deals and goes to the new deal. A workspace
 * without a pipeline offers Owners and Admins "Create your pipeline" and tells everyone else whom to ask.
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
  const [creatingIn, setCreatingIn] = useState<string | undefined>(undefined);
  const owners = useOwnerOptions(workspaceId);
  const [toast, setToast] = useState<string | null>(null);
  const dismiss = useCallback(() => setToast(null), []);
  const failure = salesFailure(pipelines.error);
  const list = pipelines.data ?? [];
  const selected = list.find((p) => p.id === params.get("pipeline")) ?? list[0];
  const owner = params.get("owner") ?? "";
  const setParam = (name: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(name, value);
    else next.delete(name);
    router.replace(`${pathname}?${next}`);
  };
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
                <Button
                  variant="primary"
                  onClick={() => {
                    setCreatingIn(undefined);
                    setCreatingDeal(true);
                  }}
                >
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
          <div className="flex flex-wrap items-end gap-3">
            {list.length > 1 ? (
              <SelectField
                id="board-pipeline"
                label="Pipeline"
                className="w-full md:w-72"
                value={selected.id}
                options={list.map((p) => ({ value: p.id, label: p.name }))}
                onChange={(event) => setParam("pipeline", event.target.value)}
              />
            ) : (
              <p className="m-0 flex min-w-0 flex-wrap items-baseline gap-x-2 self-center text-sm">
                <span className="text-ink-muted">Pipeline</span>
                <span className="min-w-0 font-semibold [overflow-wrap:anywhere]">{selected.name}</span>
              </p>
            )}
            {membership.data.role !== "REP" && (
              <ComboboxField
                id="board-owner"
                label="Owner"
                className="w-full md:w-56"
                value={owner}
                onChange={(next) => setParam("owner", next)}
                options={[
                  { value: "", label: "Any owner" },
                  { value: membership.data.membershipId, label: "Me" },
                  ...owners.options.filter((o) => o.value !== membership.data?.membershipId),
                  ...(owners.canUnassign ? [{ value: "unassigned", label: "Unassigned" }] : []),
                ]}
                searchPlaceholder="Search members"
                emptyText="No member matches."
              />
            )}
          </div>
          <BoardView
            workspaceId={workspaceId}
            pipeline={selected}
            owner={owner}
            currency={settings.data.currency}
            myMembershipId={membership.data.membershipId}
            canMove={membership.data.permissions.includes("deals.update")}
            canCreate={canCreateDeal && startable.some((p) => p.id === selected.id)}
            onCreate={(stageId) => {
              setCreatingIn(stageId);
              setCreatingDeal(true);
            }}
            onToast={setToast}
          />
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
          defaultStageId={view === "board" ? creatingIn : undefined}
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

/** Shaped like the board: the pipeline line, then columns with a header and an empty body. */
function BoardSkeleton() {
  return (
    <div className="grid min-w-0 grid-cols-1 gap-4" aria-busy="true">
      <LoadingStatus label="Loading the board" />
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
