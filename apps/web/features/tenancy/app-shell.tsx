"use client";
import { useQueryClient } from "@tanstack/react-query";
import {
  Building2,
  CalendarDays,
  ChartColumn,
  ChevronRight,
  ChevronsUpDown,
  History,
  House,
  Inbox,
  KanbanSquare,
  LifeBuoy,
  ListChecks,
  ListFilter,
  LogOut,
  Mail,
  Mails,
  Menu,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Settings,
  ShieldCheck,
  Target,
  UsersRound,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useParams, usePathname, useRouter } from "next/navigation";
import { useEffect, useState, useTransition, type ReactNode } from "react";
import { LoadingStatus } from "../../components/shared/loading-status";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { Avatar } from "../../components/ui/avatar";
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
import { Tooltip, TooltipProvider } from "../../components/ui/tooltip";
import { SignalsProvider } from "./signals";
import { cn } from "../../lib/cn";
import { isRecordId } from "../../lib/record-id";
import { authReference } from "../auth/public";
import { ApiFailure, failureMessage, failureReference, failureScope, type Schema } from "./api";
import { rememberWorkspace } from "./entry";
import { ModuleClosed } from "./module-closed";
import { type ModuleKey, useMembership, useSuspended } from "./queries";
import { useSession } from "./session";
import { SuspendedWorkspace } from "./suspended";
import { WorkspaceSwitcher } from "./workspace-switcher";
import { TextSkeleton } from "../../components/shared/skeletons";

interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  /**
   * Sub-pages of a section, shown as tabs inside it and as the breadcrumb's last step. A page shows when the member
   * holds its permission, or any one of a list, and with `needsBilling` only on a server that uses billing. `also` is a second kind of record a page lists, at its own address.
   */
  pages?: ReadonlyArray<{ href: string; label: string; permission?: string | readonly string[]; module?: ModuleKey; needsBilling?: boolean; record?: string; also?: { href: string; record: string; module?: ModuleKey } }>;
  /** Permission from the role matrix that the item needs; the server enforces it regardless. */
  permission?: string | readonly string[];
  /** The module it belongs to: without it the item is gone and its addresses say so (BR-OPS-029). */
  module?: ModuleKey;
  /** What one record of the section is called, for the breadcrumb on its detail page ("Contact"). */
  record?: string;
  /** A second kind of record that belongs to the section, at its own address. */
  also?: { href: string; record: string; module?: ModuleKey };
}

interface NavGroup {
  id: string;
  label: string;
  items: readonly NavItem[];
}

/** Configuration-driven navigation. Only implemented features appear here; a group with no permitted item is hidden. */
const navigation: readonly NavGroup[] = [
  {
    id: "workspace",
    label: "Workspace",
    items: [
      { href: "", label: "Home", icon: House },
      { href: "/inbox", label: "Inbox", icon: Mails, permission: "conversations.read", module: "conversations" },
      { href: "/calendar", label: "Calendar", icon: CalendarDays, permission: "meetings.read", module: "calendar" },
      { href: "/dashboard", label: "Dashboard", icon: ChartColumn, permission: "deals.read", module: "reports" },
      { href: "/tasks", label: "My tasks", icon: ListChecks, permission: "tasks.read", module: "activities" },
    ],
  },
  {
    id: "customers",
    label: "Customers",
    items: [
      { href: "/companies", label: "Companies", icon: Building2, permission: "companies.read", module: "contacts", record: "Company" },
      { href: "/contacts", label: "Contacts", icon: UsersRound, permission: "contacts.read", module: "contacts", record: "Contact" },
      { href: "/segments", label: "Segments", icon: ListFilter, permission: "segments.manage", module: "marketing" },
      { href: "/tickets", label: "Tickets", icon: LifeBuoy, permission: "tickets.read", module: "support", record: "Ticket" },
    ],
  },
  {
    id: "sales",
    label: "Sales",
    items: [
      { href: "/leads", label: "Leads", icon: Inbox, permission: "leads.read", module: "leads", record: "Lead" },
      { href: "/deals", label: "Deals", icon: KanbanSquare, permission: "deals.read", module: "deals", record: "Deal", also: { href: "/quotes", record: "Quote", module: "sales_operations" } },
      { href: "/products", label: "Products", icon: Package, permission: "workspace.settings.read", module: "sales_operations" },
      { href: "/targets", label: "Targets", icon: Target, permission: "deals.read", module: "sales_operations" },
      { href: "/reports", label: "Reports", icon: History, permission: ["deals.read", "leads.read", "tickets.read"], module: "reports" },
    ],
  },
  {
    id: "administration",
    label: "Administration",
    items: [
      {
        href: "/settings",
        label: "Settings",
        icon: Settings,
        permission: "workspace.settings.read",
        pages: [
          { href: "", label: "General" },
          { href: "/members", label: "Members" },
          { href: "/roles", label: "Roles & permissions", permission: "members.read" },
          { href: "/teams", label: "Teams" },
          { href: "/pipelines", label: "Pipelines", module: "deals" },
          { href: "/quotes", label: "Quotes", module: "sales_operations" },
          { href: "/customization", label: "Customization", permission: ["customization.manage", "tags.manage"], module: "customization" },
          { href: "/scoring", label: "Lead scoring", permission: "scoring.manage", module: "automation" },
          { href: "/automation", label: "Automation", permission: "automation.read", module: "automation", record: "Rule" },
          { href: "/integrations", label: "Integrations", permission: "integrations.read", record: "Connection", also: { href: "/forms", record: "Web form", module: "lead_capture" } },
          { href: "/api-keys", label: "API keys", permission: "integrations.manage", module: "api" },
          { href: "/webhooks", label: "Webhooks", permission: "integrations.manage", module: "api" },
          { href: "/inboxes", label: "Inboxes", permission: "inboxes.manage", module: "conversations" },
          { href: "/support", label: "Support", permission: "sla.manage", module: "support" },
          { href: "/audit", label: "Audit log", permission: "audit.read" },
          { href: "/billing", label: "Billing", permission: "billing.read", needsBilling: true },
          { href: "/support-access", label: "Support access", permission: "support.access.decide" },
          { href: "/erase", label: "Erase workspace", permission: "workspace.erase" },
        ],
      },
    ],
  },
];

const items = navigation.flatMap((group) => group.items);

/** Pages reached from the header rather than the sidebar, named in the breadcrumb. */
const pagesOutsideNavigation: Record<string, string> = { "/notifications": "Notifications", "/mailbox": "My mailbox", "/security": "Security", "/support": "Support" };

/** Modules of pages that no navigation item owns, by the first step of their address. */
const modulesOutsideNavigation: Record<string, ModuleKey> = { mailbox: "conversations", imports: "imports" };

/** The group and section that own a path below the workspace (`""` for Home), and the sub-page within it. */
function locate(rest: string) {
  const item = items.find((entry) =>
    entry.href === "" ? rest === "" : rest === entry.href || rest.startsWith(`${entry.href}/`) || (entry.also && rest.startsWith(`${entry.also.href}/`)),
  );
  const group = navigation.find((g) => item && g.items.includes(item));
  const page = item?.pages?.find((p) => `${item.href}${p.href}` === rest);
  // A record under a sub-page, such as one connection under Integrations.
  const under = (href: string | undefined) => Boolean(item && href && rest.startsWith(`${item.href}${href}/`));
  const owner = page ? undefined : item?.pages?.find((p) => (p.record && under(p.href)) || under(p.also?.href));
  const parent = owner && { label: owner.label, href: owner.href, record: under(owner.also?.href) ? owner.also?.record : owner.record };
  return { group, item, page, parent };
}

/** The module that a path below the workspace belongs to; undefined for what every workspace has. */
function moduleAt(rest: string): ModuleKey | undefined {
  const { item, page } = locate(rest);
  if (!item) return modulesOutsideNavigation[rest.split("/")[1] ?? ""];
  if (item.also && rest.startsWith(`${item.also.href}/`)) return item.also.module;
  const under = (href: string) => rest.startsWith(`${item.href}${href}/`);
  const owner = page ?? item.pages?.find((one) => one.href !== "" && under(one.href));
  if (owner) return owner.module;
  return item.pages?.find((one) => one.also && under(one.also.href))?.also?.module ?? item.module;
}

/** Whether a member with these permissions, in a workspace with these modules, sees the item. */
export const isShown = ({ permission, module }: Pick<NavItem, "permission" | "module">, { permissions, modules }: Access) =>
  (!module || modules.includes(module)) && (!permission || [permission].flat().some((one) => permissions.includes(one)));

type Access = Pick<Schema["MyMembership"], "permissions" | "modules">;

export const settingsPages = items.find((item) => item.href === "/settings")?.pages ?? [];

export function useWorkspaceId() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  return workspaceId;
}

function Navigation({
  workspaceId,
  access,
  collapsed,
  onNavigate,
}: {
  workspaceId: string;
  access: Access | undefined;
  collapsed: boolean;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  if (!access) {
    return (
      <div aria-busy="true">
        <NavigationSkeleton collapsed={collapsed} />
      </div>
    );
  }
  const current = locate(pathname.slice(`/w/${workspaceId}`.length)).item;
  const groups = navigation
    .map((group) => ({ ...group, items: group.items.filter((item) => isShown(item, access)) }))
    .filter((group) => group.items.length > 0);
  return (
    <nav aria-label="Workspace" className="grid gap-0.5 px-3 pb-3">
      {groups.map((group, index) => (
        <div key={group.id} className="grid">
          {/* Collapsed, the heading takes no height and the group adds no gap, so every icon is the same 2 px apart. */}
          <div
            className={cn(
              "grid transition-[grid-template-rows,opacity] duration-(--motion-slow) ease-standard motion-reduce:transition-none",
              collapsed ? "grid-rows-[0fr] opacity-0" : "grid-rows-[1fr]",
            )}
          >
            <div className="min-h-0 overflow-hidden">
              <p
                id={`nav-group-${group.id}`}
                className={cn(
                  "m-0 truncate px-3 pb-1.5 text-xs text-ink-subtle",
                  index === 0 ? "pt-2" : "pt-5",
                )}
              >
                {group.label}
              </p>
            </div>
          </div>
          <ul aria-labelledby={`nav-group-${group.id}`} className="m-0 grid list-none gap-0.5 p-0">
            {group.items.map((item) => {
              const active = current === item;
              const Icon = item.icon;
              return (
                <li key={item.label} className="grid">
                  <Tooltip label={item.label} disabled={!collapsed}>
                    <Link
                      href={`/w/${workspaceId}${item.href}`}
                      onClick={onNavigate}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "flex h-8 min-w-0 shrink-0 items-center gap-3 rounded-control px-3 text-sm font-medium text-ink-muted no-underline transition-colors duration-(--motion-fast) ease-standard hover:bg-surface-muted hover:text-ink motion-reduce:transition-none max-md:h-10",
                        active &&
                          "bg-surface text-ink shadow-[0_0_0_1px_var(--border-subtle)] hover:bg-surface hover:text-ink [&>svg]:text-action",
                      )}
                    >
                      <Icon className="size-4 shrink-0" aria-hidden="true" />
                      <SidebarLabel hidden={collapsed}>{item.label}</SidebarLabel>
                    </Link>
                  </Tooltip>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

/**
 * A sidebar label that stays in the accessible name when collapsed and fades with the width change instead of
 * appearing before the column has room for it.
 */
function SidebarLabel({ hidden, children }: { hidden: boolean; children: ReactNode }) {
  return (
    <span
      className={cn(
        "min-w-0 truncate transition-opacity duration-(--motion-slow) ease-standard motion-reduce:transition-none",
        hidden && "opacity-0",
      )}
    >
      {children}
    </span>
  );
}

function UserMenu() {
  const { identity, signOut } = useSession();
  const workspaceId = useWorkspaceId();
  const canConnect = Boolean(useMembership(workspaceId).data?.permissions.includes("mailbox.connect"));
  // A failed sign out leaves the user signed in and the page usable; it says so where sign out shows its progress.
  const [failure, setFailure] = useState<{ cause: unknown } | null>(null);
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
          className="shrink-0 cursor-pointer rounded-full border-0 bg-transparent p-0 [&>span]:transition-shadow [&>span]:duration-(--motion-fast) hover:[&>span]:shadow-[0_0_0_2px_var(--border-subtle)] aria-expanded:[&>span]:shadow-[0_0_0_2px_var(--border-subtle)] motion-reduce:[&>span]:transition-none"
        >
          <Avatar name={identity.name} />
        </DropdownMenuTrigger>
        {/* Only account actions that exist are offered: there is no profile page. The demo account cannot change its sign-in. */}
        <DropdownMenuContent align="end" className="w-72 max-w-[calc(100vw-1rem)]">
          <DropdownMenuLabel className="flex items-center gap-3 px-2 py-2 font-normal">
            <Avatar name={identity.name} size="md" />
            <span className="grid min-w-0">
              <span className="line-clamp-2 text-sm font-semibold text-ink [overflow-wrap:anywhere]">{identity.name}</span>
              <span className="text-meta text-ink-subtle [overflow-wrap:anywhere]">{identity.email}</span>
            </span>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          {canConnect && (
            <DropdownMenuItem asChild>
              <Link href={`/w/${workspaceId}/mailbox`}>
                <Mail aria-hidden="true" />
                My mailbox
              </Link>
            </DropdownMenuItem>
          )}
          {!identity.demo && (
            <DropdownMenuItem asChild>
              <Link href={`/w/${workspaceId}/security`}>
                <ShieldCheck aria-hidden="true" />
                Security
              </Link>
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={leave}>
            <LogOut aria-hidden="true" />
            Sign out
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}

interface Crumb {
  label: string;
  href?: string;
  /** The navigation group: context only, left out below 768 px for room. */
  group?: boolean;
}

/**
 * Group, section, then the settings page or the record kind on a detail page ("Customers › Contacts › Contact"). From
 * a deeper page the section links back to its list; the last step is the current page.
 */
function Breadcrumb({ pathname, workspaceId }: { pathname: string; workspaceId: string }) {
  const rest = pathname.slice(`/w/${workspaceId}`.length);
  const { group, item, page, parent } = locate(rest);
  const trail: Crumb[] = [];
  if (rest.startsWith("/support/")) trail.push({ label: "Support", href: `/w/${workspaceId}/support` }, { label: "Request" });
  else if (!item) trail.push({ label: pagesOutsideNavigation[rest] ?? "Folio" });
  else {
    if (group && group.id !== "workspace") trail.push({ label: group.label, group: true });
    trail.push({ label: item.label, href: rest === item.href ? undefined : `/w/${workspaceId}${item.href}` });
    if (page) trail.push({ label: page.label });
    else if (parent?.record) {
      trail.push({ label: parent.label, href: `/w/${workspaceId}${item.href}${parent.href}` });
      trail.push({ label: parent.record });
    } else if (rest !== item.href && item.record) trail.push({ label: item.also && rest.startsWith(`${item.also.href}/`) ? item.also.record : item.record });
  }
  return (
    <nav aria-label="Breadcrumb" className="min-w-0 flex-1">
      <ol className="m-0 flex min-w-0 list-none items-center gap-1 p-0 text-meta">
        {trail.map((crumb, index) => {
          const last = index === trail.length - 1;
          const afterGroup = trail[index - 1]?.group;
          return (
            <li key={crumb.label} className={cn("flex min-w-0 items-center gap-1", !last && "shrink-0", crumb.group && "max-md:hidden")}>
              {index > 0 && (
                <ChevronRight className={cn("size-3 shrink-0 text-ink-subtle", afterGroup && "max-md:hidden")} aria-hidden="true" />
              )}
              {crumb.href ? (
                <Link
                  href={crumb.href}
                  className="truncate text-ink-muted no-underline transition-colors duration-(--motion-fast) ease-standard hover:text-ink hover:underline motion-reduce:transition-none"
                >
                  {crumb.label}
                </Link>
              ) : (
                <span aria-current={last ? "page" : undefined} className={cn("truncate", last ? "font-medium text-ink" : "text-ink-subtle")}>
                  {crumb.label}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

const collapsedKey = "folio.sidebar.collapsed";

/**
 * The sidebar's collapsed state, remembered on this device across reloads and workspaces. A display preference only:
 * nothing about the user or workspace is stored. The shell renders only in the browser (behind the session gate), so
 * reading storage on the first render cannot mismatch server HTML. Storage that is blocked falls back to expanded.
 */
function useCollapsedPreference() {
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return window.localStorage.getItem(collapsedKey) === "true";
    } catch {
      return false;
    }
  });
  const toggle = () =>
    setCollapsed((value) => {
      try {
        window.localStorage.setItem(collapsedKey, String(!value));
      } catch {
        // Not remembered; the toggle still applies to this page.
      }
      return !value;
    });
  return [collapsed, toggle] as const;
}

/**
 * Authenticated shell for one workspace: sidebar, header with the given search and actions, user menu and mobile drawer,
 * and the given banner above every page.
 * One signal stream serves the header and the page.
 */
export function AppShell({ search, actions, banner, children }: { search?: ReactNode; actions?: ReactNode; banner?: ReactNode; children: ReactNode }) {
  const workspaceId = useWorkspaceId();
  const pathname = usePathname();
  const client = useQueryClient();
  const membership = useMembership(workspaceId);
  const suspended = useSuspended(workspaceId);
  const [collapsed, toggleCollapsed] = useCollapsedPreference();
  // The width animates only after the user toggles it, so a remembered collapsed state is not replayed on load.
  const [animated, setAnimated] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const router = useRouter();
  // Pending from the click until the new workspace renders (or the navigation fails). Meanwhile the old workspace's
  // links are inert: no click, and no hover prefetch, reaches a workspace the user is leaving.
  const [switching, startSwitch] = useTransition();
  const switchTo = (id: string) => startSwitch(() => router.push(`/w/${id}`));

  // Only a workspace the user could actually open is remembered for the next sign-in.
  const { identity } = useSession();
  const opened = Boolean(membership.data) && !suspended;
  useEffect(() => {
    if (opened) rememberWorkspace(identity.id, workspaceId);
  }, [opened, identity.id, workspaceId]);

  // Switching workspace cancels in-flight requests for the previous one and drops its data.
  useEffect(() => {
    const other = (key: readonly unknown[]) => key[2] === "workspace" && key[3] !== workspaceId;
    void client.cancelQueries({ predicate: (query) => other(query.queryKey) });
    client.removeQueries({ predicate: (query) => other(query.queryKey) });
  }, [client, workspaceId]);

  if (!isRecordId(workspaceId) || (membership.error instanceof ApiFailure && membership.error.status === 404)) {
    return (
      <main className="grid min-h-svh place-items-center bg-surface-subtle p-6 text-sm">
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

  if (suspended) {
    return (
      <SuspendedWorkspace key={workspaceId} workspaceId={workspaceId}>
        {children}
      </SuspendedWorkspace>
    );
  }

  const needed = moduleAt(pathname.slice(`/w/${workspaceId}`.length));
  const closed = Boolean(needed && membership.data && !membership.data.modules.includes(needed));
  const sidebar = (mobile: boolean) => (
    <>
      <div className="px-3 pt-3 pb-1">
        <WorkspaceSwitcher
          workspaceId={workspaceId}
          collapsed={collapsed && !mobile}
          onSwitch={switchTo}
          onCreate={() => router.push("/onboarding")}
        />
      </div>
      <div inert={switching} aria-busy={switching || undefined} className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
        <Navigation
          workspaceId={workspaceId}
          access={membership.data}
          collapsed={collapsed && !mobile}
          onNavigate={mobile ? () => setDrawer(false) : undefined}
        />
      </div>
    </>
  );

  return (
    <TooltipProvider>
      <SignalsProvider workspaceId={workspaceId}>
        <div
          className={cn(
            "min-h-svh bg-surface text-sm text-ink md:grid",
            animated && "transition-[grid-template-columns] duration-(--motion-slow) ease-standard motion-reduce:transition-none",
            collapsed ? "md:grid-cols-[var(--sidebar-collapsed)_minmax(0,1fr)]" : "md:grid-cols-[var(--sidebar-width)_minmax(0,1fr)]",
          )}
        >
          <aside
            aria-label="Sidebar"
            className="sticky top-0 hidden h-svh flex-col overflow-x-hidden border-r border-border-subtle bg-surface-subtle md:flex"
          >
            {sidebar(false)}
            <div className="shrink-0 border-t border-border-subtle p-3">
              <Tooltip label="Expand sidebar" disabled={!collapsed}>
                <Button
                  variant="ghost"
                  size="sm"
                  className="w-full justify-start gap-3 px-3 text-sm"
                  aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
                  aria-expanded={!collapsed}
                  onClick={() => {
                    setAnimated(true);
                    toggleCollapsed();
                  }}
                >
                  {collapsed ? <PanelLeftOpen aria-hidden="true" /> : <PanelLeftClose aria-hidden="true" />}
                  <SidebarLabel hidden={collapsed}>Collapse</SidebarLabel>
                </Button>
              </Tooltip>
            </div>
          </aside>
          <div className="flex min-w-0 flex-col">
            <header className="sticky top-0 z-sticky flex h-header items-center gap-3 border-b border-border-subtle bg-surface px-4 md:px-6 lg:px-8">
              <Sheet open={drawer} onOpenChange={setDrawer}>
                <SheetTrigger asChild>
                  <Button variant="ghost" size="icon" className="-ml-2 md:hidden" aria-label="Open navigation">
                    <Menu aria-hidden="true" />
                  </Button>
                </SheetTrigger>
                <SheetContent>
                  <SheetTitle className="sr-only">Navigation</SheetTitle>
                  <div className="flex min-h-0 flex-1 flex-col gap-2 pt-12">{sidebar(true)}</div>
                </SheetContent>
              </Sheet>
              <Breadcrumb pathname={pathname} workspaceId={workspaceId} />
              <div inert={switching}>{search}</div>
              {actions && (
                <div inert={switching} className="flex items-center gap-1">
                  {actions}
                </div>
              )}
              <UserMenu />
            </header>
            <main className="min-w-0 flex-1 px-4 pt-6 pb-12 md:px-6 lg:px-8 lg:pt-7">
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
                <div key={workspaceId}>
                  {banner}
                  {closed && membership.data ? <ModuleClosed workspaceId={workspaceId} membership={membership.data} /> : children}
                </div>
              )}
            </main>
          </div>
        </div>
      </SignalsProvider>
    </TooltipProvider>
  );
}

/** The navigation before the member's permissions are known: the same groups, each item's icon and a placeholder. */
function NavigationSkeleton({ collapsed }: { collapsed: boolean }) {
  return (
    <div aria-hidden="true" className="grid gap-0.5 px-3 pb-3">
      {navigation.map((group, index) => (
        <div key={group.id} className="grid gap-0.5">
          {!collapsed && (
            <div className={cn("px-3 pb-1.5", index === 0 ? "pt-2" : "pt-5")}>
              <TextSkeleton line="h-4" className="w-16" />
            </div>
          )}
          {group.items.map(({ label, icon: Icon }) => (
            <div key={label} className="flex h-8 items-center gap-3 px-3 max-md:h-10">
              <Icon className="size-4 shrink-0 text-border" />
              {!collapsed && <TextSkeleton className="w-24" />}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

/** The whole app before the session is known: sidebar, header, and the placeholder of the page being opened. */
export function ShellSkeleton({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-svh bg-surface text-sm text-ink md:grid md:grid-cols-[var(--sidebar-width)_minmax(0,1fr)]" aria-busy="true">
      <LoadingStatus label="Loading workspace" />
      <div aria-hidden="true" className="sticky top-0 hidden h-svh flex-col overflow-hidden border-r border-border-subtle bg-surface-subtle md:flex">
        <div className="px-3 pt-3 pb-1">
          <div className="flex h-11 items-center gap-2 px-1.5">
            <Skeleton className="size-7 shrink-0 rounded-control" />
            <div className="grid min-w-0 flex-1">
              <TextSkeleton className="w-28" />
              <TextSkeleton line="h-4" className="w-14" />
            </div>
            <ChevronsUpDown className="size-4 shrink-0 text-border" />
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-hidden">
          <NavigationSkeleton collapsed={false} />
        </div>
        <div className="shrink-0 border-t border-border-subtle p-3">
          <div className="flex h-8 items-center gap-3 px-3">
            <PanelLeftClose className="size-4 shrink-0 text-border" />
            <TextSkeleton className="w-16" />
          </div>
        </div>
      </div>
      {/* The page's own placeholder is inside, so its announcement stays quiet: one "Loading workspace" is enough. */}
      <div aria-hidden="true" className="flex min-w-0 flex-col">
        <div className="flex h-header items-center gap-3 border-b border-border-subtle px-4 md:px-6 lg:px-8">
          <Menu className="size-4 shrink-0 text-border md:hidden" />
          <div className="min-w-0 flex-1">
            <TextSkeleton className="w-40" />
          </div>
          <div className="flex h-8 items-center gap-2 rounded-control border border-border-subtle bg-surface-subtle px-3 text-meta text-ink-subtle max-md:size-10 max-md:justify-center max-md:border-transparent max-md:bg-transparent max-md:p-0 md:w-40 lg:w-80">
            <Search className="size-4 shrink-0" />
            <span className="max-md:hidden">Search records</span>
          </div>
          <Skeleton className="size-8 shrink-0 rounded-full" />
        </div>
        <div className="min-w-0 flex-1 px-4 pt-6 pb-12 md:px-6 lg:px-8 lg:pt-7">{children}</div>
      </div>
    </div>
  );
}
