"use client";
import { Lock } from "lucide-react";
import { useState } from "react";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { LoadingStatus } from "../../components/shared/loading-status";
import { PageHeader } from "../../components/shared/page-header";
import { times } from "../../components/shared/skeletons";
import { Button } from "../../components/ui/button";
import { Skeleton } from "../../components/ui/skeleton";
import { Switch } from "../../components/ui/switch";
import { failureMessage, failureReference, failureScope, useWorkspaceId, useWorkspaceSettings } from "../tenancy/public";
import { browserZone, NotificationRow } from "./item";
import { preferenceLabels } from "./labels";
import { useMarkRead, useNotificationPreferences, useNotifications, useUpdatePreference } from "./queries";

/** The member's notifications at `/w/{workspaceId}/notifications`, with which kinds they receive. */
export function NotificationsPage() {
  const workspaceId = useWorkspaceId();
  const [unreadOnly, setUnreadOnly] = useState(true);
  const query = useNotifications(workspaceId, unreadOnly);
  const settings = useWorkspaceSettings(workspaceId);
  const markRead = useMarkRead(workspaceId);
  const zone = settings.data?.timezone ?? browserZone();
  const unread = query.data?.pages[0]?.unreadCount;
  const items = query.data?.pages.flatMap((page) => page.data) ?? [];

  return (
    <div className="grid min-w-0 gap-6">
      <PageHeader
        title="Notifications"
        description={
          unread === undefined
            ? "New ones appear here as they happen."
            : `${unread === 0 ? "Nothing" : unread >= 500 ? "500 or more" : unread} unread. New ones appear here as they happen.`
        }
        actions={
          <Button disabled={!unread} pending={markRead.isPending} pendingLabel="Marking all read" onClick={() => markRead.mutate({ all: true })}>
            Mark all read
          </Button>
        }
      />
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(18rem,1fr)]">
        <section aria-labelledby="notifications-list" className="min-w-0 rounded-surface border border-border-subtle bg-surface">
          <div className="flex items-center justify-between gap-3 border-b border-border-subtle px-4 py-2.5">
            <h2 id="notifications-list" className="sr-only">
              Notification list
            </h2>
            <fieldset className="segmented">
              <legend className="sr-only">Show</legend>
              <button type="button" className="segmented-item" aria-pressed={unreadOnly} onClick={() => setUnreadOnly(true)}>
                Unread
              </button>
              <button type="button" className="segmented-item" aria-pressed={!unreadOnly} onClick={() => setUnreadOnly(false)}>
                All
              </button>
            </fieldset>
          </div>
          {failureScope(query) === "refresh" && (
            <div className="p-4">
              <RefreshFailure requestId={failureReference(query.error)} onRetry={() => void query.refetch()} />
            </div>
          )}
          {failureScope(query) === "load" ? (
            <div className="p-4">
              <ErrorState message={failureMessage(query.error)} requestId={failureReference(query.error)} onRetry={() => void query.refetch()} />
            </div>
          ) : !query.data ? (
            <div aria-busy="true" className="grid gap-5 p-4">
              <LoadingStatus label="Loading notifications" />
              {times(5).map((place) => (
                <div key={place} aria-hidden="true" className="grid grid-cols-[2rem_1fr] gap-3">
                  <Skeleton className="size-8 rounded-full" />
                  <div className="grid gap-1.5">
                    <Skeleton className="h-4 w-3/5" />
                    <Skeleton className="h-3 w-1/4" />
                  </div>
                </div>
              ))}
            </div>
          ) : items.length === 0 ? (
            <div className="grid justify-items-center gap-1 px-4 py-12 text-center">
              <h3 className="m-0 text-base font-semibold">{unreadOnly ? "You’re all caught up" : "No notifications yet"}</h3>
              <p className="m-0 max-w-sm text-ink-muted">
                When someone gives you a lead, a deal or a task, or your import or export is ready, it shows here.
              </p>
            </div>
          ) : (
            <>
              <ul className="m-0 list-none p-0" aria-label={unreadOnly ? "Unread notifications" : "All notifications"}>
                {items.map((item) => (
                  <NotificationRow
                    key={item.id}
                    item={item}
                    zone={zone}
                    now={query.dataUpdatedAt}
                    onOpen={(opened) => {
                      if (opened.readAt === null) markRead.mutate({ ids: [opened.id] });
                    }}
                  />
                ))}
              </ul>
              {query.hasNextPage && (
                <div className="border-t border-border-subtle p-3">
                  <Button
                    variant="ghost"
                    size="sm"
                    pending={query.isFetchingNextPage}
                    pendingLabel="Loading more"
                    onClick={() => void query.fetchNextPage()}
                  >
                    Show more
                  </Button>
                </div>
              )}
            </>
          )}
        </section>
        <Preferences workspaceId={workspaceId} />
      </div>
    </div>
  );
}

/** One switch per kind; a mandatory kind is shown on and locked. */
function Preferences({ workspaceId }: { workspaceId: string }) {
  const query = useNotificationPreferences(workspaceId);
  const update = useUpdatePreference(workspaceId);
  return (
    <section aria-labelledby="notification-preferences" className="rounded-surface border border-border-subtle bg-surface">
      <h2 id="notification-preferences" className="m-0 border-b border-border-subtle px-4 py-3 text-base font-semibold">
        Preferences
      </h2>
      <div className="grid gap-1 p-4">
        {update.isError && (
          <p role="alert" className="m-0 mb-2 text-sm text-danger">
            {failureMessage(update.error)}
          </p>
        )}
        {failureScope(query) === "load" ? (
          <ErrorState message={failureMessage(query.error)} requestId={failureReference(query.error)} onRetry={() => void query.refetch()} />
        ) : !query.data ? (
          <div aria-busy="true" className="grid gap-4">
            <LoadingStatus label="Loading preferences" />
            {times(6).map((place) => (
              <div key={place} aria-hidden="true" className="flex items-center justify-between gap-3">
                <Skeleton className="h-4 w-2/3" />
                <Skeleton className="h-5 w-9 rounded-full" />
              </div>
            ))}
          </div>
        ) : (
          query.data.map((item) => {
            const id = `notification-kind-${item.kind}`;
            return (
              <div key={item.kind} className="flex min-h-10 items-center justify-between gap-3">
                <label htmlFor={id} className="grid gap-0.5 text-sm">
                  {preferenceLabels[item.kind]}
                  {item.mandatory && (
                    <span className="flex items-center gap-1 text-xs text-ink-subtle">
                      <Lock aria-hidden="true" className="size-3" />
                      For Owners and Admins; it can’t be turned off
                    </span>
                  )}
                </label>
                <Switch
                  id={id}
                  checked={item.enabled}
                  aria-disabled={item.mandatory || undefined}
                  onCheckedChange={(enabled) => {
                    if (!item.mandatory) update.mutate({ kind: item.kind, enabled });
                  }}
                />
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
