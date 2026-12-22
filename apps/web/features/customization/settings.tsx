"use client";
import { useCallback, useState } from "react";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { LoadingStatus } from "../../components/shared/loading-status";
import { PageHeader } from "../../components/shared/page-header";
import { Toast } from "../../components/shared/toast";
import { failureScope, useMembership, useWorkspaceId } from "../tenancy/public";
import type { OptionSetPurpose } from "./api";
import { FieldsSection, FieldsSkeleton } from "./fields";
import { customizationFailure } from "./labels";
import { CustomizationSkeleton, PickList } from "./pick-lists";
import { useOptionSets } from "./queries";

export const customizationDescription = "Your own fields and pick lists. Owners and Admins add, rename, reorder and archive them.";
const order: OptionSetPurpose[] = ["LEAD_SOURCE", "LIFECYCLE_STAGE"];

/**
 * Settings → Customization: the workspace's pick lists. Keys are fixed once saved (BR-CFG-001); labels, order and
 * archiving change freely, and nothing is deleted, so records keep the values they hold. Reordering uses move up and
 * move down buttons, which work by keyboard and touch alike.
 */
export function CustomizationSettings() {
  const workspaceId = useWorkspaceId();
  const membership = useMembership(workspaceId);
  const canManage = Boolean(membership.data?.permissions.includes("customization.manage"));
  const sets = useOptionSets(workspaceId);
  const [toast, setToast] = useState<string | null>(null);
  const dismiss = useCallback(() => setToast(null), []);
  const scope = failureScope(sets);
  const failure = customizationFailure(sets.error);

  return (
    <div className="grid min-w-0 gap-8">
      <PageHeader level={2} title="Customization" description={customizationDescription} />
      {/* Fields own their request and states; the pick lists below own theirs. */}
      {membership.data ? <FieldsSection canManage={canManage} onDone={setToast} /> : <FieldsSkeleton />}
      {scope === "load" && failure ? (
        <ErrorState message={failure.message} requestId={failure.requestId} onRetry={() => void sets.refetch()} />
      ) : !sets.data || !membership.data ? (
        <div className="grid gap-4" aria-busy="true">
          <LoadingStatus label="Loading pick lists" />
          <CustomizationSkeleton />
        </div>
      ) : (
        <>
          {scope === "refresh" && failure && (
            <RefreshFailure requestId={failure.requestId} onRetry={() => void sets.refetch()} />
          )}
          {order.map((purpose) => {
            const set = sets.data.find((entry) => entry.purpose === purpose);
            return set ? <PickList key={set.id} set={set} canManage={canManage} onDone={setToast} /> : null;
          })}
        </>
      )}
      <Toast message={toast} onDismiss={dismiss} />
    </div>
  );
}
