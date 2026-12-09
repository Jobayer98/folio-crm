"use client";
import { Check, ChevronsUpDown, Plus } from "lucide-react";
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
import { cn } from "../../lib/cn";
import { roleLabel } from "./labels";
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
 * can hold the old workspace's navigation still until the new one renders.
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
  const current = workspaces.data?.find((w) => w.id === workspaceId);

  if (workspaces.isPending) {
    return (
      <div className="flex h-12 items-center gap-2 px-2" aria-busy="true">
        <Skeleton className="size-8 shrink-0" />
        {!collapsed && <Skeleton className="h-4 flex-1" />}
      </div>
    );
  }
  const name = current?.name ?? "Workspace";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={cn(
          "flex h-12 w-full min-w-0 cursor-pointer items-center gap-2 rounded-control border border-transparent bg-transparent px-2 text-left font-sans text-ink hover:bg-surface-muted data-[state=open]:bg-surface-muted",
          collapsed && "justify-center px-0",
        )}
        aria-label={`Current workspace: ${name}. Switch workspace`}
        title={collapsed ? name : undefined}
      >
        <WorkspaceMark name={name} />
        {!collapsed && (
          <>
            <span className="grid min-w-0 flex-1">
              <span className="truncate text-sm font-semibold" title={name}>
                {name}
              </span>
              {current && <span className="truncate text-xs text-ink-muted">{roleLabel[current.role]}</span>}
            </span>
            <ChevronsUpDown className="size-4 shrink-0 text-ink-muted" aria-hidden="true" />
          </>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-80">
        <DropdownMenuLabel>Workspaces</DropdownMenuLabel>
        {(workspaces.data ?? []).map((workspace) => {
          const selected = workspace.id === workspaceId;
          return (
            <DropdownMenuItem
              key={workspace.id}
              disabled={workspace.erasureRequested}
              onSelect={() => {
                if (!selected) onSwitch(workspace.id);
              }}
            >
              <WorkspaceMark name={workspace.name} className="size-6 text-xs" />
              <span className="min-w-0 flex-1 truncate" title={workspace.name}>
                {workspace.name}
              </span>
              {workspace.erasureRequested ? (
                <Badge tone="warning">Erasure scheduled</Badge>
              ) : (
                <Badge>{roleLabel[workspace.role]}</Badge>
              )}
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
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onCreate}>
          <Plus aria-hidden="true" />
          Create workspace
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
