"use client";
import Link from "next/link";
import { useCallback, useState } from "react";
import { ConfirmDialog } from "../../components/shared/confirm-dialog";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { LoadingStatus } from "../../components/shared/loading-status";
import { Person } from "../../components/shared/person";
import { TextSkeleton } from "../../components/shared/skeletons";
import { Toast } from "../../components/shared/toast";
import { Switch } from "../../components/ui/switch";
import { failureMessage, failureReference, failureScope, type MfaPolicy } from "./api";
import { useMfaPolicy, useSetMfaPolicy } from "./queries";

const haveNot = (count: number) => (count === 1 ? "1 member hasn't" : `${count} members haven't`);

/** Settings → General, for an Owner only: whether every member needs two-step sign-in, and who would have to set it up. */
export function MfaPolicySettings({ workspaceId }: { workspaceId: string }) {
  const policy = useMfaPolicy(workspaceId);
  const [toast, setToast] = useState<string | null>(null);
  const dismiss = useCallback(() => setToast(null), []);
  const scope = failureScope(policy);
  return (
    <section aria-labelledby="mfa-policy-title" className="grid gap-3 border-t border-border-subtle pt-6 text-sm text-ink">
      <h3 id="mfa-policy-title" className="m-0 text-base font-semibold text-ink">
        Two-step sign-in
      </h3>
      {scope === "load" ? (
        <ErrorState message={failureMessage(policy.error)} requestId={failureReference(policy.error)} onRetry={() => void policy.refetch()} />
      ) : !policy.data ? (
        <div aria-busy="true" className="grid gap-2">
          <LoadingStatus label="Loading the sign-in rule" />
          <TextSkeleton className="w-full max-w-md" />
          <TextSkeleton className="w-64" />
        </div>
      ) : (
        <>
          {scope === "refresh" && <RefreshFailure requestId={failureReference(policy.error)} onRetry={() => void policy.refetch()} />}
          <Policy workspaceId={workspaceId} policy={policy.data} onDone={setToast} />
        </>
      )}
      <Toast message={toast} onDismiss={dismiss} />
    </section>
  );
}

function Policy({ workspaceId, policy, onDone }: { workspaceId: string; policy: MfaPolicy; onDone: (message: string) => void }) {
  const [asking, setAsking] = useState(false);
  const change = useSetMfaPolicy(workspaceId);
  const { requireMfa, ownMfa, memberCount, missingCount, missing } = policy;
  // Whoever turns it on must have it, or they would lock themselves out. The server decides the same.
  const locked = !requireMfa && !ownMfa;
  const next = !requireMfa;
  return (
    <>
      <div className="flex items-start gap-3">
        <Switch
          id="mfa-policy"
          aria-labelledby="mfa-policy-label"
          aria-describedby="mfa-policy-note"
          aria-disabled={locked || undefined}
          checked={requireMfa}
          onCheckedChange={() => {
            if (locked) return;
            change.reset();
            setAsking(true);
          }}
        />
        <div className="grid min-w-0 gap-1">
          <label id="mfa-policy-label" htmlFor="mfa-policy" className="font-medium">
            Everyone must use two-step sign-in to open this workspace
          </label>
          <p id="mfa-policy-note" className="m-0 text-ink-muted">
            {locked ? (
              <>
                Turn on two-step sign-in for your own account first, under <Link href={`/w/${workspaceId}/security`}>Security</Link>.
              </>
            ) : (
              "Members without it are asked to set it up before they can continue. Their other workspaces and your API keys are not affected."
            )}
          </p>
        </div>
      </div>
      {missingCount === 0 ? (
        <p className="m-0 text-ink-muted">{memberCount === 1 ? "You are the only member, and you have set it up." : "Every member has set it up."}</p>
      ) : (
        <div className="grid gap-2">
          <p className="m-0 text-ink-muted">
            {missingCount} of {memberCount} {memberCount === 1 ? "member hasn't" : "members haven't"} set it up yet:
          </p>
          <ul aria-label="Members without two-step sign-in" className="m-0 flex list-none flex-wrap gap-x-5 gap-y-2 p-0">
            {missing.map((name, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: two members can share a name, and the list holds no state.
              <li key={`${name}-${index}`} className="min-w-0">
                <Person name={name} />
              </li>
            ))}
            {missingCount > missing.length && <li className="text-ink-muted">and {missingCount - missing.length} more</li>}
          </ul>
        </div>
      )}
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title={next ? "Require two-step sign-in" : "Stop requiring two-step sign-in"}
        description={
          !next
            ? "Members will be able to open this workspace with their password alone, once they turn two-step sign-in off."
            : missingCount === 0
              ? "Every member has set it up. New members will have to before they can open this workspace."
              : `${haveNot(missingCount)} set it up. This workspace closes to them now and opens again once they do.`
        }
        confirmLabel={next ? "Require it" : "Stop requiring it"}
        pendingLabel="Saving…"
        pending={change.isPending}
        error={change.isError ? { message: failureMessage(change.error), requestId: failureReference(change.error) } : null}
        onConfirm={() =>
          change.mutate(next, {
            onSuccess: () => {
              setAsking(false);
              onDone(next ? "Two-step sign-in is now required." : "Two-step sign-in is no longer required.");
            },
          })
        }
      />
    </>
  );
}
