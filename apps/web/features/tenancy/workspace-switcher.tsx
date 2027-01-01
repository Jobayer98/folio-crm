"use client";
import { Check, ChevronsUpDown, Plus, RotateCw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { LoadingStatus } from "../../components/shared/loading-status";
import { Badge } from "../../components/ui/badge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import { Skeleton } from "../../components/ui/skeleton";
import { Tooltip } from "../../components/ui/tooltip";
import { initials } from "../../components/ui/avatar";
import { cn } from "../../lib/cn";
import { usePlatform } from "../../lib/platform-context";
import { failureReference } from "./api";
import { roleLabel } from "./labels";
import { useWorkspaces } from "./queries";
import { TextSkeleton, times, widthAt } from "../../components/shared/skeletons";

export function WorkspaceMark({ name, className }: { name: string; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex size-7 shrink-0 items-center justify-center rounded-control bg-action text-xs font-semibold text-on-brand",
        className,
      )}
    >
      {initials(name, "first-two")}
    </span>
  );
}

/**
 * Lists the user's active memberships with role. `onSwitch` changes the workspace in the URL; the shell owns it so it
 * can hold the old workspace's navigation still until the new one renders. The server decides access to the target
 * workspace and whether a new one may be created; the menu only reflects what it last said.
 */
export function WorkspaceSwitcher({
  workspaceId,
  collapsed = false,
  onSwitch,
  onCreate,
}: {
  workspaceId: string;
  collapsed?: boolean;
  onSwitch: (workspaceId: string) => void;
  onCreate: () => void;
}) {
  const router = useRouter();
  const workspaces = useWorkspaces();
  const list = workspaces.data ?? [];
  const current = list.find((w) => w.id === workspaceId);
  // Mirrors BR-TEN-022 from the same list the server counts (every active Owner membership is listed).
  const { registration, workspacesPerUser } = usePlatform();
  const atCap = list.filter((w) => w.role === "OWNER").length >= workspacesPerUser;
  const reference = workspaces.isError ? failureReference(workspaces.error) : undefined;
  // A retry without data puts the query back to pending; the menu stays mounted through it (loading rows, not an
  // unmount), and when the answer replaces the focused "Try again", focus moves to the first usable item.
  const loading = workspaces.isPending;
  const [content, setContent] = useState<HTMLDivElement | null>(null);
  const retried = useRef(false);
  // Open on the current workspace, scrolled into view in a long list, rather than on the first row. This runs after
  // the commit that mounts the menu, so the menu's own initial focus (a mount effect inside it) has already happened;
  // a menu opened before the list arrived moves there when the list renders. A retry instead moves to the first
  // usable item.
  useEffect(() => {
    if (!content || loading) return;
    const retry = retried.current;
    retried.current = false;
    content.querySelector<HTMLElement>(retry ? '[role="menuitem"]:not([data-disabled])' : '[data-current="true"]')?.focus();
  }, [content, loading]);

  const name = current?.name ?? "Workspace";
  return (
    <DropdownMenu>
      <Tooltip label={name} disabled={!collapsed}>
        <DropdownMenuTrigger
          className="flex h-11 w-full min-w-0 cursor-pointer items-center gap-2 rounded-control border border-transparent bg-transparent px-1.5 text-left font-sans text-ink transition-colors duration-(--motion-fast) ease-standard hover:bg-surface-muted aria-expanded:bg-surface-muted motion-reduce:transition-none"
          aria-label={loading ? "Loading workspaces. Switch workspace" : `Current workspace: ${name}. Switch workspace`}
          aria-busy={loading || undefined}
        >
          {loading ? (
            // Spans, not the Skeleton div, because a button may only contain phrasing content.
            <span aria-hidden="true" className="size-7 shrink-0 rounded-control bg-surface-muted" />
          ) : (
            <WorkspaceMark name={name} />
          )}
          <span
            aria-hidden={collapsed || undefined}
            className={cn(
              "flex min-w-0 flex-1 items-center gap-2 transition-opacity duration-(--motion-slow) ease-standard motion-reduce:transition-none",
              collapsed && "opacity-0",
            )}
          >
            {loading ? (
              // The name over the role.
              <span aria-hidden="true" className="grid flex-1 gap-1">
                <span className="h-3 w-28 max-w-full rounded-inline bg-surface-muted" />
                <span className="h-2.5 w-14 rounded-inline bg-surface-muted" />
              </span>
            ) : (
              <span className="grid min-w-0 flex-1">
                <span className="truncate text-sm font-semibold">{name}</span>
                {current && <span className="truncate text-xs text-ink-subtle">{roleLabel[current.role]}</span>}
              </span>
            )}
            <ChevronsUpDown className="size-4 shrink-0 text-ink-muted" aria-hidden="true" />
          </span>
        </DropdownMenuTrigger>
      </Tooltip>
      <DropdownMenuContent
        ref={setContent}
        align="start"
        side={collapsed ? "right" : "bottom"}
        className="grid w-72 max-w-[calc(100vw-1rem)] overflow-hidden p-0"
      >
        <DropdownMenuLabel className="px-3 pt-3 pb-1">Your workspaces</DropdownMenuLabel>
        {loading ? (
          <div className="grid gap-1 px-2 pb-2" aria-busy="true">
            <LoadingStatus label="Loading workspaces" />
            {times(2).map((row) => (
              <div key={row} aria-hidden="true" className="flex h-12 items-center gap-2 px-1">
                <Skeleton className="size-7 shrink-0 rounded-control" />
                <div className="grid min-w-0 flex-1">
                  <TextSkeleton className={widthAt(row)} />
                  <TextSkeleton line="h-4" className="w-14" />
                </div>
              </div>
            ))}
          </div>
        ) : workspaces.isError && list.length === 0 ? (
          <div className="grid gap-1 px-1 pb-1">
            <p role="alert" className="m-0 px-2 py-1.5 text-sm text-danger">
              Could not load your workspaces.
              {reference && <span className="block text-xs text-ink-muted">Reference: {reference}</span>}
            </p>
            <DropdownMenuItem
              onSelect={(event) => {
                event.preventDefault(); // keep the menu open to show the answer
                retried.current = true;
                void workspaces.refetch();
              }}
            >
              <RotateCw aria-hidden="true" />
              Try again
            </DropdownMenuItem>
          </div>
        ) : (
          // Its own scroll region, so a long list never pushes "Create workspace" out of reach.
          <div className="grid max-h-[min(20rem,calc(var(--radix-dropdown-menu-content-available-height,24rem)-6rem))] gap-0.5 overflow-y-auto overscroll-contain px-1 pb-1">
            {list.map((workspace) => {
              const selected = workspace.id === workspaceId;
              return (
                <DropdownMenuItem
                  key={workspace.id}
                  data-current={selected || undefined}
                  onSelect={() => {
                    // A workspace awaiting erasure opens only its cancel page (listed for Owners only).
                    if (workspace.erasureRequested) router.push(`/workspaces/${workspace.id}/erasure`);
                    else if (!selected) onSwitch(workspace.id);
                  }}
                  className={cn("min-h-12 gap-3 px-2", selected && "bg-action-tint data-highlighted:bg-action-tint")}
                >
                  <WorkspaceMark name={workspace.name} />
                  <span className="grid min-w-0 flex-1">
                    <span className="line-clamp-2 font-medium [overflow-wrap:anywhere]">{workspace.name}</span>
                    {workspace.erasureRequested ? (
                      <Badge tone="warning" className="mt-0.5 justify-self-start">
                        Erasure scheduled
                      </Badge>
                    ) : workspace.suspended ? (
                      <Badge tone="warning" className="mt-0.5 justify-self-start">
                        Suspended
                      </Badge>
                    ) : (
                      <span className="text-xs text-ink-muted">{roleLabel[workspace.role]}</span>
                    )}
                  </span>
                  {selected ? (
                    <>
                      <Check className="text-action!" aria-hidden="true" />
                      <span className="sr-only">(current)</span>
                    </>
                  ) : (
                    <span className="size-4 shrink-0" aria-hidden="true" />
                  )}
                </DropdownMenuItem>
              );
            })}
          </div>
        )}
        {registration === "OPEN" && (
          <>
            <DropdownMenuSeparator className="mx-0 my-0" />
            <div className="p-1">
              <DropdownMenuItem
                onSelect={onCreate}
                disabled={atCap}
                className="font-medium text-action [&_svg]:text-action data-disabled:[&_svg]:text-ink-subtle"
              >
                <Plus aria-hidden="true" />
                <span className="grid min-w-0">
                  Create workspace
                  {atCap && (
                    <span className="text-xs font-normal text-ink-muted">
                      You already own the maximum of {workspacesPerUser} {workspacesPerUser === 1 ? "workspace" : "workspaces"}.
                    </span>
                  )}
                </span>
              </DropdownMenuItem>
            </div>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
