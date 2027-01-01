"use client";
import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { Badge } from "../../components/ui/badge";
import { usePlatform } from "../../lib/platform-context";
import { AuthLayout } from "../auth/public";
import { ApiFailure, failureMessage, failureReference, failureScope } from "./api";
import { canOpen, onlyChoice } from "./entry";
import { roleLabel } from "./labels";
import { useWorkspaces } from "./queries";
import { WorkspaceMark } from "./workspace-switcher";

const dateFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });

/**
 * Workspace selection, the landing page after sign-in. No memberships: onboarding. Exactly one workspace that can be
 * opened: go there, even if others are suspended or awaiting erasure (the switcher still lists them).
 * Otherwise the user chooses. The list comes from the API, which returns only the caller's active memberships, and each
 * workspace page authorizes again.
 */
/**
 * Workspace entry while it loads. Also the session gate's fallback on /workspaces, so checking the session and loading
 * the list read as one state.
 */
export function WorkspacesLoading({ label = "Loading your workspaces…" }: { label?: string }) {
  return (
    <AuthLayout>
      <div className="auth-actions">
        <p role="status" className="sr-only">
          {label}
        </p>
        <div className="auth-loading" aria-hidden="true">
          <span />
          <span />
        </div>
      </div>
    </AuthLayout>
  );
}

export function WorkspaceEntry() {
  const router = useRouter();
  const { registration } = usePlatform();
  const workspaces = useWorkspaces();
  const list = workspaces.data;
  const only = list && onlyChoice(list);

  useEffect(() => {
    if (!list) return;
    if (list.length === 0) router.replace("/onboarding");
    else if (only) router.replace(`/w/${only.id}`);
  }, [list, only, router]);

  const scope = failureScope(workspaces);
  if (scope === "load") {
    return (
      <AuthLayout>
        <h1>Your workspaces</h1>
        <div className="mt-6">
          <ErrorState
            message={failureMessage(workspaces.error)}
            requestId={workspaces.error instanceof ApiFailure ? workspaces.error.requestId : undefined}
            onRetry={() => void workspaces.refetch()}
          />
        </div>
      </AuthLayout>
    );
  }
  if (!list || list.length === 0 || only) return <WorkspacesLoading />;
  return (
    <AuthLayout>
      <h1>Choose a workspace</h1>
      <p className="auth-intro">You are a member of {list.length} workspaces.</p>
      {scope === "refresh" && (
        <div className="mt-6">
          <RefreshFailure requestId={failureReference(workspaces.error)} onRetry={() => void workspaces.refetch()} />
        </div>
      )}
      <ul className="mt-6 mb-0 flex list-none flex-col gap-2 p-0">
        {list.map((workspace) => (
          <li key={workspace.id} className="min-w-0">
            {workspace.erasureRequested ? (
              <Link
                href={`/workspaces/${workspace.id}/erasure`}
                className="flex min-h-14 w-full items-center gap-3 rounded-control border border-border-subtle bg-surface-subtle px-3 py-2 text-ink-muted no-underline hover:border-border hover:text-ink"
              >
                <WorkspaceMark name={workspace.name} className="opacity-60" />
                <span className="grid min-w-0 flex-1">
                  <span className="truncate font-semibold" title={workspace.name}>
                    {workspace.name}
                  </span>
                  <span className="text-sm">
                    Erasure scheduled
                    {workspace.erasureDueAt ? ` for ${dateFormat.format(new Date(workspace.erasureDueAt))}` : ""}
                  </span>
                </span>
                <Badge tone="warning">Cancel erasure</Badge>
                <ChevronRight className="size-4 shrink-0 text-ink-muted" aria-hidden="true" />
              </Link>
            ) : (
              <Link
                href={`/w/${workspace.id}`}
                className="flex min-h-14 w-full items-center gap-3 rounded-control border border-border-subtle bg-surface px-3 py-2 text-ink no-underline hover:border-border hover:bg-surface-subtle hover:text-ink"
              >
                <WorkspaceMark name={workspace.name} className={canOpen(workspace) ? undefined : "opacity-60"} />
                <span className="min-w-0 flex-1 truncate font-semibold" title={workspace.name}>
                  {workspace.name}
                </span>
                {workspace.suspended ? <Badge tone="warning">Suspended</Badge> : <Badge>{roleLabel[workspace.role]}</Badge>}
                <ChevronRight className="size-4 shrink-0 text-ink-muted" aria-hidden="true" />
              </Link>
            )}
          </li>
        ))}
      </ul>
      {registration === "OPEN" && (
        <div className="mt-6">
          <Link href="/onboarding">Create another workspace</Link>
        </div>
      )}
    </AuthLayout>
  );
}
