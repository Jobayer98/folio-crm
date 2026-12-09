"use client";
import { ArrowRight, Building2 } from "lucide-react";
import Link from "next/link";
import { LoadingStatus } from "../../components/shared/loading-status";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { PageHeader } from "../../components/shared/page-header";
import { Skeleton } from "../../components/ui/skeleton";
import { ApiFailure, failureMessage, failureReference, failureScope } from "./api";
import { useWorkspaceId } from "./app-shell";
import { roleLabel } from "./labels";
import { useMembership, useWorkspaceSettings } from "./queries";

/** Workspace landing page. Shows only real data: the workspace, the caller's role and what they can do next. */
export function WorkspaceHome() {
  const workspaceId = useWorkspaceId();
  const settings = useWorkspaceSettings(workspaceId);
  const membership = useMembership(workspaceId);

  const scope = failureScope(settings);
  if (scope === "load") {
    return (
      <ErrorState
        message={failureMessage(settings.error)}
        requestId={settings.error instanceof ApiFailure ? settings.error.requestId : undefined}
        onRetry={() => void settings.refetch()}
      />
    );
  }
  if (!settings.data || !membership.data) {
    return (
      // grid-cols-1 (minmax(0, 1fr)) keeps the 20rem placeholder inside a 288 px column at 320 px.
      <div className="grid max-w-content grid-cols-1 gap-4" aria-busy="true">
        <LoadingStatus label="Loading workspace" />
        <Skeleton className="h-7 w-64 max-w-full" />
        <Skeleton className="h-4 w-80 max-w-full" />
        <Skeleton className="mt-6 h-32" />
      </div>
    );
  }
  const canEdit = membership.data.permissions.includes("workspace.settings.update");
  return (
    <div className="grid max-w-content gap-8">
      <PageHeader
        title={settings.data.name}
        description={`You are ${/^[AEIOU]/.test(roleLabel[membership.data.role]) ? "an" : "a"} ${roleLabel[membership.data.role]} in this workspace.`}
      />
      {scope === "refresh" && <RefreshFailure requestId={failureReference(settings.error)} onRetry={() => void settings.refetch()} />}
      <section aria-labelledby="ready-title" className="grid justify-items-start gap-3 rounded-control border border-dashed border-border-subtle px-6 py-8">
        <span className="inline-flex size-10 items-center justify-center rounded-full bg-action-tint text-action">
          <Building2 className="size-5" aria-hidden="true" />
        </span>
        <h2 id="ready-title" className="m-0 text-base font-semibold">
          Your workspace is ready
        </h2>
        <p className="m-0 max-w-prose text-sm text-ink-muted">
          Companies, contacts, leads and deals your team adds will appear here. Amounts use{" "}
          <span className="font-medium text-ink">{settings.data.currency}</span> and dates follow{" "}
          <span className="font-medium text-ink">{settings.data.timezone.replaceAll("_", " ")}</span>.
        </p>
        <Link
          href={`/w/${workspaceId}/settings`}
          className="inline-flex items-center gap-1.5 text-sm font-semibold no-underline hover:underline"
        >
          {canEdit ? "Review workspace settings" : "View workspace settings"}
          <ArrowRight className="size-4" aria-hidden="true" />
        </Link>
      </section>
    </div>
  );
}
