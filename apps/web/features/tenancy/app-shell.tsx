"use client";
import { useQueryClient } from "@tanstack/react-query";
import {
  Building2,
  ChevronRight,
  House,
  Inbox,
  KanbanSquare,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  UsersRound,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useParams, usePathname, useRouter } from "next/navigation";
import { useEffect, useState, useTransition, type ReactNode } from "react";
import { LoadingStatus } from "../../components/shared/loading-status";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { Button } from "../../components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "../../components/ui/sheet";
import { Skeleton } from "../../components/ui/skeleton";
import { cn } from "../../lib/cn";
import { authReference } from "../auth/public";
import { ApiFailure, failureMessage, failureReference, failureScope } from "./api";
import { useMembership } from "./queries";
import { useSession } from "./session";
import { WorkspaceSwitcher } from "./workspace-switcher";

interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Sub-pages of a section, shown as tabs inside it and as the breadcrumb's last step. */
  pages?: ReadonlyArray<{ href: string; label: string }>;
  /** Permission from the role matrix that the item needs; the server enforces it regardless. */
  permission?: string;
}

/** Configuration-driven navigation. Only implemented features appear here. */
const navigation: NavItem[] = [
  { href: "", label: "Home", icon: House },
  { href: "/companies", label: "Companies", icon: Building2, permission: "companies.read" },
  { href: "/contacts", label: "Contacts", icon: UsersRound, permission: "contacts.read" },
  { href: "/leads", label: "Leads", icon: Inbox, permission: "leads.read" },
  { href: "/deals", label: "Deals", icon: KanbanSquare, permission: "deals.read" },
  {
    href: "/settings",
    label: "Settings",
    icon: Settings,
    permission: "workspace.settings.read",
    pages: [
      { href: "", label: "General" },
      { href: "/members", label: "Members" },
      { href: "/teams", label: "Teams" },
      { href: "/pipelines", label: "Pipelines" },
    ],
  },
];

/** The section that owns a path below the workspace (`""` for Home), and the sub-page within it. */
function locate(rest: string) {
  const item = navigation.find((entry) => (entry.href === "" ? rest === "" : rest === entry.href || rest.startsWith(`${entry.href}/`)));
  const page = item?.pages?.find((p) => `${item.href}${p.href}` === rest);
  return { item, page };
}

export const settingsPages = navigation.find((item) => item.href === "/settings")?.pages ?? [];

export function useWorkspaceId() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  return workspaceId;
}

function Navigation({
  workspaceId,
  permissions,
  collapsed,
  onNavigate,
}: {
  workspaceId: string;
  permissions: readonly string[] | undefined;
  collapsed: boolean;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  if (!permissions) {
    return (
      <div className="grid gap-1 px-2" aria-busy="true">
        <Skeleton className="h-9" />
        <Skeleton className="h-9" />
      </div>
    );
  }
  return (
    <nav aria-label="Workspace" className="grid gap-0.5 px-2">
      {navigation
        .filter((item) => !item.permission || permissions.includes(item.permission))
        .map((item) => {
          const href = `/w/${workspaceId}${item.href}`;
          const active = locate(pathname.slice(`/w/${workspaceId}`.length)).item === item;
          const Icon = item.icon;
          return (
            <Link
              key={item.label}
              href={href}
              onClick={onNavigate}
              aria-current={active ? "page" : undefined}
              title={collapsed ? item.label : undefined}
              className={cn(
                "flex h-9 min-w-0 items-center gap-3 rounded-control px-2.5 text-sm font-medium text-ink-muted no-underline hover:bg-surface-muted hover:text-ink",
                active && "bg-action-tint text-action hover:bg-action-tint hover:text-action",
                collapsed && "justify-center px-0",
              )}
            >
              <Icon className="size-4 shrink-0" aria-hidden="true" />
              {collapsed ? <span className="sr-only">{item.label}</span> : <span className="truncate">{item.label}</span>}
            </Link>
          );
        })}
    </nav>
  );
}

function UserMenu() {
  const { identity, signOut } = useSession();
  // A failed sign out leaves the user signed in and the page usable; it says so where sign out shows its progress.
  const [failure, setFailure] = useState<{ cause: unknown } | null>(null);
  const initial = Array.from(identity.name.trim())[0]?.toUpperCase() ?? "?";
  const leave = () => {
    setFailure(null);
    signOut().catch((cause: unknown) => setFailure({ cause }));
  };
  return (
    <>
      {failure && (
        <div className="fixed right-4 bottom-4 left-4 z-toast flex justify-end">
          <div className="rounded-control bg-surface shadow-overlay">
            <ErrorState
              message="Could not sign out. Try again."
              requestId={authReference(failure.cause)}
              onRetry={leave}
            />
          </div>
        </div>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={`Account: ${identity.name}`}
          className="inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full border border-border-subtle bg-surface-muted font-sans text-sm font-semibold text-ink hover:border-border"
        >
          {initial}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuLabel className="grid gap-0.5">
            <span className="truncate text-sm font-semibold text-ink">{identity.name}</span>
            <span className="truncate font-normal">{identity.email}</span>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onSelect={leave}
          >
            <LogOut aria-hidden="true" />
            Sign out
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}

function Breadcrumb({ pathname, workspaceId }: { pathname: string; workspaceId: string }) {
  const rest = pathname.slice(`/w/${workspaceId}`.length);
  const { item, page } = locate(rest);
  const trail = item ? [item.label, ...(page ? [page.label] : [])] : ["Folio"];
  return (
    <nav aria-label="Breadcrumb" className="min-w-0 flex-1">
      <ol className="m-0 flex min-w-0 list-none items-center gap-1.5 p-0 text-sm">
        {trail.map((label, index) => {
          const last = index === trail.length - 1;
          return (
            <li key={label} className={cn("flex min-w-0 items-center gap-1.5", !last && "shrink-0")}>
              {index > 0 && <ChevronRight className="size-4 shrink-0 text-ink-subtle" aria-hidden="true" />}
              <span
                aria-current={last ? "page" : undefined}
                className={cn("truncate", last ? "font-semibold text-ink" : "text-ink-muted")}
              >
                {label}
              </span>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/** Authenticated shell for one workspace: sidebar, header, user menu and mobile drawer. */
export function AppShell({ children }: { children: ReactNode }) {
  const workspaceId = useWorkspaceId();
  const pathname = usePathname();
  const client = useQueryClient();
  const membership = useMembership(workspaceId);
  const [collapsed, setCollapsed] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const router = useRouter();
  // Pending from the click until the new workspace renders (or the navigation fails). Meanwhile the old workspace's
  // links are inert: no click, and no hover prefetch, reaches a workspace the user is leaving.
  const [switching, startSwitch] = useTransition();
  const switchTo = (id: string) => startSwitch(() => router.push(`/w/${id}`));

  // Switching workspace cancels in-flight requests for the previous one and drops its data.
  useEffect(() => {
    const other = (key: readonly unknown[]) => key[2] === "workspace" && key[3] !== workspaceId;
    void client.cancelQueries({ predicate: (query) => other(query.queryKey) });
    client.removeQueries({ predicate: (query) => other(query.queryKey) });
  }, [client, workspaceId]);

  if (membership.error instanceof ApiFailure && membership.error.status === 404) {
    return (
      <main className="grid min-h-svh place-items-center bg-surface-subtle p-6">
        <div className="grid max-w-md gap-4 text-center">
          <h1 className="m-0 text-xl font-semibold text-ink">This workspace is not available</h1>
          <p className="m-0 text-sm text-ink-muted">
            It may not exist, or your membership is no longer active. Choose one of your workspaces instead.
          </p>
          <div>
            <Button variant="primary" asChild>
              <Link href="/workspaces">Choose a workspace</Link>
            </Button>
          </div>
        </div>
      </main>
    );
  }

  const permissions = membership.data?.permissions;
  const sidebar = (mobile: boolean) => (
    <>
      <div className={cn("px-2 pt-3 pb-2", collapsed && !mobile && "px-3")}>
        <WorkspaceSwitcher
          workspaceId={workspaceId}
          collapsed={collapsed && !mobile}
          onSwitch={switchTo}
          onCreate={() => router.push("/onboarding")}
        />
      </div>
      <div inert={switching} aria-busy={switching || undefined}>
        <Navigation
          workspaceId={workspaceId}
          permissions={permissions}
          collapsed={collapsed && !mobile}
          onNavigate={mobile ? () => setDrawer(false) : undefined}
        />
      </div>
    </>
  );

  return (
    <div
      className={cn(
        "min-h-svh bg-surface text-sm text-ink md:grid",
        collapsed ? "md:grid-cols-[var(--sidebar-collapsed)_minmax(0,1fr)]" : "md:grid-cols-[var(--sidebar-width)_minmax(0,1fr)]",
      )}
    >
      <aside
        aria-label="Sidebar"
        className="sticky top-0 hidden h-svh flex-col border-r border-border-subtle bg-surface-subtle md:flex"
      >
        {sidebar(false)}
        <div className="mt-auto p-2">
          <Button
            variant="ghost"
            size="sm"
            className={cn("w-full justify-start", collapsed && "justify-center px-0")}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-expanded={!collapsed}
            onClick={() => setCollapsed((value) => !value)}
          >
            {collapsed ? <PanelLeftOpen aria-hidden="true" /> : <PanelLeftClose aria-hidden="true" />}
            {!collapsed && "Collapse"}
          </Button>
        </div>
      </aside>
      <div className="flex min-w-0 flex-col">
        <header className="sticky top-0 z-sticky flex h-header items-center gap-3 border-b border-border-subtle bg-surface px-4 lg:px-8">
          <Sheet open={drawer} onOpenChange={setDrawer}>
            <SheetTrigger asChild>
              <Button variant="ghost" size="icon" className="-ml-2 md:hidden" aria-label="Open navigation">
                <Menu aria-hidden="true" />
              </Button>
            </SheetTrigger>
            <SheetContent>
              <SheetTitle className="sr-only">Navigation</SheetTitle>
              <div className="flex flex-col gap-2 pt-12">{sidebar(true)}</div>
            </SheetContent>
          </Sheet>
          <Breadcrumb pathname={pathname} workspaceId={workspaceId} />
          <UserMenu />
        </header>
        <main className="min-w-0 flex-1 px-4 py-6 md:px-6 lg:px-8 lg:py-8">
          {failureScope(membership) === "refresh" && (
            <RefreshFailure requestId={failureReference(membership.error)} onRetry={() => void membership.refetch()} />
          )}
          {failureScope(membership) === "load" ? (
            <ErrorState
              message={failureMessage(membership.error)}
              requestId={membership.error instanceof ApiFailure ? membership.error.requestId : undefined}
              onRetry={() => void membership.refetch()}
            />
          ) : (
            <div key={workspaceId}>{children}</div>
          )}
        </main>
      </div>
    </div>
  );
}

export function ShellSkeleton() {
  return (
    <div className="min-h-svh md:grid md:grid-cols-[var(--sidebar-width)_minmax(0,1fr)]" aria-busy="true">
      <LoadingStatus label="Loading workspace" />
      <div className="hidden h-svh flex-col gap-3 border-r border-border-subtle bg-surface-subtle p-3 md:flex">
        <Skeleton className="h-12" />
        <Skeleton className="h-9" />
        <Skeleton className="h-9" />
      </div>
      <div>
        <div className="flex h-header items-center justify-between border-b border-border-subtle px-4 lg:px-8">
          <Skeleton className="h-5 w-32" />
          <Skeleton className="size-9 rounded-full" />
        </div>
        <div className="grid max-w-content gap-4 px-4 py-6 md:px-6 lg:px-8 lg:py-8">
          <Skeleton className="h-7 w-48" />
          <Skeleton className="h-4 w-72 max-w-full" />
        </div>
      </div>
    </div>
  );
}
