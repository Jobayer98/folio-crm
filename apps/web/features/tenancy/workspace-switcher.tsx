"use client";
import { Check, ChevronsUpDown, Plus, RotateCw } from "lucide-react";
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
import { cn } from "../../lib/cn";
import { failureReference } from "./api";
import { ownedWorkspaceCap, roleLabel } from "./labels";
import { useWorkspaces } from "./queries";

export function WorkspaceMark({ name, className }: { name: string; className?: string }) {
  const initial = Array.from(name.trim())[0]?.toUpperCase() ?? "?";
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex size-8 shrink-0 items-center justify-center rounded-control bg-brand-panel text-sm font-semibold text-on-brand",
        className,
      )}
    >
      {initial}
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
  const workspaces = useWorkspaces();
  const list = workspaces.data ?? [];
  const current = list.find((w) => w.id === workspaceId);
  // Mirrors BR-TEN-022 from the same list the server counts (every active Owner membership is listed).
  const atCap = list.filter((w) => w.role === "OWNER").length >= ownedWorkspaceCap;
  const reference = workspaces.isError ? failureReference(workspaces.error) : undefined;
  // A retry without data puts the query back to pending; the menu stays mounted through it (loading rows, not an
  // unmount), and when the answer replaces the focused "Try again", focus moves to the first usable item.
  const loading = workspaces.isPending;
  const content = useRef<HTMLDivElement>(null);
  const retried = useRef(false);
  const [open, setOpen] = useState(false);
  // Open on the current workspace, scrolled into view in a long list, rather than on the first row. The menu's portal
  // mounts and takes its initial focus in the commits after `open` changes, so this waits two frames to follow them.
  useEffect(() => {
    if (!open) return;
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => content.current?.querySelector<HTMLElement>('[data-current="true"]')?.focus());
    });
    return () => cancelAnimationFrame(frame);
  }, [open]);
  useEffect(() => {
    if (loading || !retried.current) return;
    retried.current = false;
    content.current?.querySelector<HTMLElement>('[role="menuitem"]:not([data-disabled])')?.focus();
  }, [loading]);

  const name = current?.name ?? "Workspace";
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <Tooltip label={name} disabled={!collapsed}>
        <DropdownMenuTrigger
          className="flex h-12 w-full min-w-0 cursor-pointer items-center gap-2 rounded-control border border-transparent bg-transparent px-2 text-left font-sans text-ink transition-colors duration-(--motion-fast) ease-standard hover:bg-surface-muted aria-expanded:bg-surface-muted motion-reduce:transition-none"
          aria-label={loading ? "Loading workspaces. Switch workspace" : `Current workspace: ${name}. Switch workspace`}
          aria-busy={loading || undefined}
        >
          {loading ? (
            // Spans, not the Skeleton div, because a button may only contain phrasing content.
            <span aria-hidden="true" className="size-8 shrink-0 rounded-control bg-surface-muted" />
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
              <span aria-hidden="true" className="h-4 flex-1 rounded-control bg-surface-muted" />
            ) : (
              <span className="grid min-w-0 flex-1">
                <span className="truncate text-sm font-semibold">{name}</span>
                {current && <span className="truncate text-xs text-ink-muted">{roleLabel[current.role]}</span>}
              </span>
            )}
            <ChevronsUpDown className="size-4 shrink-0 text-ink-muted" aria-hidden="true" />
          </span>
        </DropdownMenuTrigger>
      </Tooltip>
      <DropdownMenuContent
        ref={content}
        align="start"
        side={collapsed ? "right" : "bottom"}
        className="grid w-72 max-w-[calc(100vw-1rem)] overflow-hidden p-0"
      >
        <DropdownMenuLabel className="px-3 pt-3 pb-1 font-semibold tracking-wide uppercase">Your workspaces</DropdownMenuLabel>
        {loading ? (
          <div className="grid gap-1 px-2 pb-2" aria-busy="true">
            <LoadingStatus label="Loading workspaces" />
            <Skeleton className="h-12" />
            <Skeleton className="h-12" />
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
                  disabled={workspace.erasureRequested}
                  onSelect={() => {
                    if (!selected) onSwitch(workspace.id);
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
                  You already own the maximum of {ownedWorkspaceCap} workspaces.
                </span>
              )}
            </span>
          </DropdownMenuItem>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
