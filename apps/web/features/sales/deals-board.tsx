"use client";
import { Columns3, List, Plus, Settings2 } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { LoadingStatus } from "../../components/shared/loading-status";
import { ErrorState } from "../../components/shared/error-state";
import { PageHeader } from "../../components/shared/page-header";
import { ComboboxField } from "../../components/shared/combobox-field";
import { SelectField } from "../../components/shared/select-field";
import { Toast } from "../../components/shared/toast";
import { Button } from "../../components/ui/button";
import { followInPage, setUrl } from "../../lib/url";
import { useOwnerOptions } from "../customers/public";
import { useMembership, useWorkspaceId, useWorkspaceSettings } from "../tenancy/public";
import { salesFailure } from "./labels";
import { DealFormDialog } from "./deal-form";
import { DealsList } from "./deals-list";
import { CreatePipelineDialog } from "./pipeline-form";
import { NoPipeline } from "./pipeline-settings";
import { usePipelines } from "./queries";
import { BoardColumnsSkeleton, DealsViewSkeleton, type DealsView } from "./board-skeleton";

// The board is loaded only when it is shown; its skeleton stands in meanwhile.
const BoardView = dynamic(() => import("./board-view"), { ssr: false, loading: () => <BoardLoading /> });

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
  const view: DealsView = params.get("view") === "board" ? "board" : "list";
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
    setUrl(`${pathname}?${next}`, "replace");
  };
  // BR-SAL-014, BR-SAL-027: a deal starts in an active Open stage, so "New deal" needs one.
  const startable = useMemo(
    () => (pipelines.data ?? []).filter((p) => p.stages.some((s) => s.category === "OPEN" && s.archivedAt === null)),
    [pipelines.data],
  );
  const canCreateDeal = Boolean(membership.data?.permissions.includes("deals.create")) && startable.length > 0;
  // `?new=1` (the dashboard's "Create a deal") opens the form once, then leaves the address.
  const asked = params.get("new") === "1";
  useEffect(() => {
    if (!asked || !canCreateDeal) return;
    setCreatingDeal(true);
    setUrl(pathname, "replace");
  }, [asked, canCreateDeal, pathname]);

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
        <div className="grid min-w-0 grid-cols-1 gap-4" aria-busy="true">
          <LoadingStatus label={view === "board" ? "Loading the board" : "Loading deals"} />
          <ViewSwitch view={view} pathname={pathname} />
          <DealsViewSkeleton view={view} />
        </div>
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
            onToast={setToast}
          />
        </div>
      ) : (
        <div className="grid min-w-0 grid-cols-1 gap-4">
          <ViewSwitch view={view} pathname={pathname} />
          {/* One toolbar row: which pipeline, then whose deals. */}
          <div className="flex flex-wrap items-center gap-3">
            {list.length > 1 ? (
              <SelectField
                id="board-pipeline"
                label="Pipeline"
                className="w-full md:w-72"
                value={selected.id}
                options={list.map((p) => ({ value: p.id, label: p.name }))}
                onValueChange={(value) => setParam("pipeline", value)}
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
                hideLabel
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
function ViewSwitch({ view, pathname }: { view: DealsView; pathname: string }) {
  const item = (target: DealsView, label: string, Icon: typeof List) => {
    const href = target === "board" ? `${pathname}?view=board` : pathname;
    return (
      <Link
        href={href}
        prefetch={false}
        onClick={followInPage(href)}
        aria-current={view === target ? "page" : undefined}
        className="segmented-item"
      >
        <Icon className="size-4" aria-hidden="true" />
        {label}
      </Link>
    );
  };
  return (
    <nav aria-label="Deal views" className="segmented">
      {item("list", "List", List)}
      {item("board", "Board", Columns3)}
    </nav>
  );
}

/** The board while its code loads. */
function BoardLoading() {
  return (
    <div aria-busy="true">
      <LoadingStatus label="Loading the board" />
      <BoardColumnsSkeleton />
    </div>
  );
}
