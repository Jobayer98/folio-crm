"use client";
import { Bell } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { LoadingStatus } from "../../components/shared/loading-status";
import { times } from "../../components/shared/skeletons";
import { Button } from "../../components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "../../components/ui/popover";
import { Skeleton } from "../../components/ui/skeleton";
import { failureMessage, failureReference, useWorkspaceId, useWorkspaceSettings } from "../tenancy/public";
import { browserZone, NotificationRow } from "./item";
import { useMarkRead, useNotificationFeed } from "./queries";

/** The unread count as the badge shows it. */
const badge = (count: number) => (count > 99 ? "99+" : String(count));

/** The header's bell: the unread count, and a panel with the newest notifications. */
export function NotificationBell() {
  const workspaceId = useWorkspaceId();
  const feed = useNotificationFeed(workspaceId);
  const settings = useWorkspaceSettings(workspaceId);
  const markRead = useMarkRead(workspaceId);
  const [open, setOpen] = useState(false);
  const unread = feed.data?.unreadCount ?? 0;
  const zone = settings.data?.timezone ?? browserZone();
  const items = feed.data?.data ?? [];

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" className="relative" aria-label={unread ? `Notifications, ${badge(unread)} unread` : "Notifications"}>
          <Bell aria-hidden="true" />
          {unread > 0 && (
            <span
              aria-hidden="true"
              className="absolute -top-0.5 -right-1 grid h-4.5 min-w-4.5 place-items-center rounded-full bg-action px-1 text-[0.625rem] leading-none font-semibold text-on-brand tabular-nums"
            >
              {badge(unread)}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(24rem,calc(100vw-1rem))] p-0" aria-label="Notifications">
        <div className="flex items-center justify-between gap-3 border-b border-border-subtle px-4 py-2.5">
          <h2 className="m-0 text-sm font-semibold">Notifications</h2>
          <Button
            variant="ghost"
            size="sm"
            disabled={unread === 0}
            pending={markRead.isPending}
            pendingLabel="Marking all read"
            onClick={() => markRead.mutate({ all: true })}
          >
            Mark all read
          </Button>
        </div>
        <div className="max-h-[min(28rem,70svh)] overflow-y-auto">
          {feed.isError && !feed.data ? (
            <div className="grid justify-items-start gap-2 p-4 text-sm">
              <p className="m-0 text-ink-muted">{failureMessage(feed.error)}</p>
              {failureReference(feed.error) && <p className="m-0 text-xs text-ink-subtle">Reference {failureReference(feed.error)}</p>}
              <Button size="sm" onClick={() => void feed.refetch()}>
                Try again
              </Button>
            </div>
          ) : !feed.data ? (
            <div aria-busy="true" className="grid gap-4 p-4">
              <LoadingStatus label="Loading notifications" />
              {times(3).map((place) => (
                <div key={place} aria-hidden="true" className="grid grid-cols-[2rem_1fr] gap-3">
                  <Skeleton className="size-8 rounded-full" />
                  <div className="grid gap-1.5">
                    <Skeleton className="h-4 w-4/5" />
                    <Skeleton className="h-3 w-1/3" />
                  </div>
                </div>
              ))}
            </div>
          ) : items.length === 0 ? (
            <div className="grid justify-items-center gap-1 px-4 py-8 text-center">
              <p className="m-0 font-semibold">You’re all caught up</p>
              <p className="m-0 text-ink-muted">When someone gives you a lead, a deal or a task, it shows here.</p>
            </div>
          ) : (
            <ul className="m-0 list-none p-0" aria-label="Newest notifications">
              {items.map((item) => (
                <NotificationRow
                  key={item.id}
                  item={item}
                  zone={zone}
                  now={feed.dataUpdatedAt}
                  onOpen={(opened) => {
                    if (opened.readAt === null) markRead.mutate({ ids: [opened.id] });
                    setOpen(false);
                  }}
                />
              ))}
            </ul>
          )}
        </div>
        <div className="border-t border-border-subtle px-4 py-2.5">
          <Link href={`/w/${workspaceId}/notifications`} className="record-link text-sm" onClick={() => setOpen(false)}>
            See all notifications
          </Link>
        </div>
      </PopoverContent>
    </Popover>
  );
}
