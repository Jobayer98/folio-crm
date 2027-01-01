"use client";
import { Clock } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { ErrorState } from "../../components/shared/error-state";
import { Button } from "../../components/ui/button";
import { AuthLayout } from "../auth/public";
import { ApiFailure, failureMessage, failureScope } from "./api";
import { useErasure, useWorkspaces } from "./queries";
import { WorkspacesLoading } from "./workspace-entry";

const dateFormat = new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeStyle: "short" });

/**
 * The one page an Owner can still open for a workspace awaiting erasure (BR-TEN-023). The workspace list says which
 * workspaces are pending; the API decides again on cancel.
 */
export function ErasurePending() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  const router = useRouter();
  const workspaces = useWorkspaces();
  const { cancel } = useErasure(workspaceId);
  const [failure, setFailure] = useState<unknown>(null);
  const workspace = workspaces.data?.find((w) => w.id === workspaceId);

  if (failureScope(workspaces) === "load") {
    return (
      <AuthLayout>
        <h1>Erasure requested</h1>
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
  if (!workspaces.data) return <WorkspacesLoading />;
  if (!workspace?.erasureRequested) {
    return (
      <AuthLayout>
        <h1>Nothing to cancel</h1>
        <p className="auth-intro">This workspace is not awaiting erasure, or you cannot manage it.</p>
        <div className="mt-6">
          <Link href="/workspaces">Back to your workspaces</Link>
        </div>
      </AuthLayout>
    );
  }
  const due = workspace.erasureDueAt ? dateFormat.format(new Date(workspace.erasureDueAt)) : undefined;
  return (
    <AuthLayout>
      <h1>Erasure requested</h1>
      <p className="auth-intro">
        {workspace.name} is closed to every member while it waits to be erased.
      </p>
      <div className="mt-6 flex items-start gap-3 rounded-control border border-warning bg-warning-tint px-4 py-3 text-ink">
        <Clock className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
        <p className="m-0 text-sm">
          {due ? (
            <>
              Erasure starts on <strong className="font-semibold">{due}</strong>.
            </>
          ) : (
            "Erasure starts after the waiting period."
          )}{" "}
          After that, nothing in the workspace can be recovered. Cancel to keep it.
        </p>
      </div>
      {failure !== null && (
        <div className="mt-4">
          <ErrorState message={failureMessage(failure)} requestId={failure instanceof ApiFailure ? failure.requestId : undefined} />
          {failure instanceof ApiFailure && failure.code === "MFA_SETUP_REQUIRED" && (
            <p className="mt-3 mb-0 text-sm">
              <Link href="/workspaces/security">Set up two-step sign-in</Link>, then come back to cancel.
            </p>
          )}
        </div>
      )}
      <div className="mt-6 flex flex-wrap items-center gap-3">
        <Button
          variant="primary"
          pending={cancel.isPending}
          pendingLabel="Cancelling…"
          onClick={() => {
            setFailure(null);
            cancel.mutate(undefined, {
              onSuccess: () => router.replace(`/w/${workspaceId}`),
              onError: (error) => {
                setFailure(error);
                if (error instanceof ApiFailure && error.code === "NOT_REQUESTED") void workspaces.refetch();
              },
            });
          }}
        >
          Cancel erasure
        </Button>
        <Link href="/workspaces">Back to your workspaces</Link>
      </div>
    </AuthLayout>
  );
}
