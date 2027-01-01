"use client";
import { useCallback, useState } from "react";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { LoadingStatus } from "../../components/shared/loading-status";
import { PageHeader } from "../../components/shared/page-header";
import { Toast } from "../../components/shared/toast";
import { failureScope, useMembership, useModule, useWorkspaceId } from "../tenancy/public";
import type { OptionSetPurpose } from "./api";
import { FieldsSection, FieldsSkeleton } from "./fields";
import { customizationFailure } from "./labels";
import { CustomizationSkeleton, PickList } from "./pick-lists";
import { useOptionSets } from "./queries";
import { TagsSection } from "./tags";

export const customizationDescription = "Your own fields, pick lists and tags. Owners and Admins change fields and pick lists; Managers also manage tags.";
const order: OptionSetPurpose[] = ["LEAD_SOURCE", "LIFECYCLE_STAGE", "TICKET_CATEGORY"];

/**
 * Settings → Customization: fields, pick lists and tags. Managers hold only `tags.manage`, so they see the tags alone.
 * Pick list keys are fixed once saved (BR-CFG-001); labels, order and archiving change freely, and nothing is deleted, so records keep the values they hold. Reordering uses move up and
 * move down buttons, which work by keyboard and touch alike.
 */
export function CustomizationSettings() {
  const workspaceId = useWorkspaceId();
  const membership = useMembership(workspaceId);
  const canManage = Boolean(membership.data?.permissions.includes("customization.manage"));
  const canTag = Boolean(membership.data?.permissions.includes("tags.manage"));
  const sets = useOptionSets(workspaceId);
  const [toast, setToast] = useState<string | null>(null);
  const dismiss = useCallback(() => setToast(null), []);
  const hasTickets = useModule(workspaceId, "support");
  const scope = failureScope(sets);
  const failure = customizationFailure(sets.error);

  return (
    <div className="grid min-w-0 gap-8">
      <PageHeader level={2} title="Customization" description={customizationDescription} />
      {canTag && !canManage ? null : (
        <>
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
                return set && (purpose !== "TICKET_CATEGORY" || hasTickets) ? <PickList key={set.id} set={set} canManage={canManage} onDone={setToast} /> : null;
              })}
            </>
          )}
        </>
      )}
      {canTag && <TagsSection onDone={setToast} />}
      <Toast message={toast} onDismiss={dismiss} />
    </div>
  );
}
