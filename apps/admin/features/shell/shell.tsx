"use client";
import { ChevronDown, ChevronsUpDown, CircleUser, Keyboard, Lock, LogOut, Menu as MenuIcon, PanelLeftClose, PanelLeftOpen, Search, Shield, UserCog } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Menu, type MenuEntry, Tip, useToast } from "../../components/overlays";
import { Avatar, Crumb, Icon } from "../../components/ui";
import { api, failureText } from "../../lib/api";
import { number, plural } from "../../lib/format";
import { showCurrent } from "../../lib/show-current";
import { allowedNavigation, home } from "./navigation";
import { Notifications } from "./notifications";
import { StatusLink, usePlatformStatus } from "./platform-status";
import { useMedia, useStored } from "./preferences";
import { SearchDialog, searchWords } from "./search";
import { usePageInfo, useSession } from "./session";
import { ShortcutsDialog, useShortcuts } from "./shortcuts";
import { useTicketOverview } from "./ticket-counts";

/** The frame around every page behind the sign-in: sidebar, bar, search, shortcuts and account menu. */
export function Shell({ children }: { children: ReactNode }) {
  const { me, can } = useSession();
  const deadJobs = usePlatformStatus().data?.data.deadJobs ?? 0;
  const openTickets = useTicketOverview().data?.open ?? 0;
  const pathname = usePathname();
  const phone = useMedia("(max-width: 899.98px)");
  const narrow = useMedia("(max-width: 1199.98px)");
  const [stored, store] = useStored("sidebar");
  const [closedGroups, storeClosedGroups] = useStored("closed-groups");
  const [drawer, setDrawer] = useState(false);
  const [searching, setSearching] = useState(false);
  const [showingShortcuts, setShowingShortcuts] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const sidebar = useRef<HTMLElement>(null);
  const links = useRef<HTMLElement>(null);
  const main = useRef<HTMLElement>(null);
  const toast = useToast();

  const collapsed = !phone && (stored ? stored === "collapsed" : narrow);
  const open = phone && drawer;
  const toggleSidebar = () => (phone ? setDrawer(!drawer) : store(collapsed ? "open" : "collapsed"));
  const groups = allowedNavigation(can);
  const closed = new Set(closedGroups?.split(","));
  const toggleGroup = (id: string) => {
    if (!closed.delete(id)) closed.add(id);
    storeClosedGroups([...closed].filter(Boolean).join(","));
  };

  useShortcuts({ groups, onSearch: () => setSearching(true), onToggleSidebar: toggleSidebar, onHelp: () => setShowingShortcuts(true) });

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new page closes the drawer.
  useEffect(() => setDrawer(false), [pathname]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: each page has its own link, and the drawer shows it when it opens.
  useEffect(() => showCurrent(links.current), [pathname, open]);
  useEffect(() => {
    if (!open) return;
    sidebar.current?.querySelector<HTMLElement>("a")?.focus();
    const close = (event: KeyboardEvent) => event.key === "Escape" && setDrawer(false);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("keydown", close);
      // Only now: while the drawer is open, the page behind it takes no focus.
      menuButton.current?.focus();
    };
  }, [open]);

  async function signOut() {
    try {
      await api("POST", "logout");
      window.location.replace("/login?signedout=1");
    } catch (error) {
      toast("You are still signed in", { tone: "danger", detail: failureText(error) });
    }
  }
  const account: MenuEntry[] = [
    { label: "My profile", icon: CircleUser, href: "/account" },
    { label: "Account settings", icon: UserCog, href: "/account/preferences" },
    { label: "Keyboard shortcuts", icon: Keyboard, onSelect: () => setShowingShortcuts(true) },
    "separator",
    { label: "Sign out", icon: LogOut, onSelect: signOut },
  ];
  const accountHeader = (
    <>
      <div className="medium">{me.name}</div>
      <div className="xsmall muted">{me.email}</div>
      <div className="xsmall muted">{me.role}</div>
    </>
  );
  /** Names what the narrow rail shows as an icon only. */
  const named = (text: string, node: ReactNode) => (collapsed ? <Tip text={text} side="right">{node}</Tip> : node);

  return (
    <>
      <a
        className="skip-link"
        href="#page"
      >
        Skip to content
      </a>
      <div className="shell" data-collapsed={collapsed} data-drawer={open}>
        <aside className="sidebar" id="sidebar" aria-label="Platform navigation" ref={sidebar}>
          <div className="sb-brand">
            <Link className="sb-home" href={home} aria-label="Folio CRM Platform Admin, start page">
              <LogoTile />
              <span className="sb-name">
                <strong>Folio CRM</strong>
                <span>
                  <Icon of={Shield} />
                  Platform Admin
                </span>
              </span>
            </Link>
          </div>
          <nav className="sb-nav" aria-label="Main" ref={links}>
            {groups.map((group) => {
              const active = group.items.some((item) => isCurrent(item.href, pathname));
              const expanded = active || !closed.has(group.id);
              return (
                <div className="sb-group" key={group.id}>
                  <button type="button" className="sb-heading" aria-expanded={expanded} aria-controls={`sb-${group.id}`} onClick={() => toggleGroup(group.id)}>
                    {group.label}
                    <Icon of={ChevronDown} />
                  </button>
                  <ul className="sb-items" id={`sb-${group.id}`} hidden={!expanded && !collapsed}>
                    {group.items.map((item) => {
                      const count = countOf(item.href, deadJobs, openTickets);
                      return (
                        <li key={item.href}>
                          {named(
                            count ? `${item.label}, ${count.text}` : item.label,
                            <Link
                              className="sb-link"
                              href={item.href}
                              aria-current={isCurrent(item.href, pathname) ? "page" : undefined}
                              aria-label={count ? `${item.label}, ${count.text}` : collapsed ? item.label : undefined}
                            >
                              <Icon of={item.icon} />
                              <span className="label">{item.label}</span>
                              {count && (
                                <span className="sb-count" data-tone={count.tone}>
                                  {number(count.value)}
                                </span>
                              )}
                            </Link>,
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              );
            })}
          </nav>
          <div className="sb-foot">
            <Menu
              label="Account"
              header={accountHeader}
              items={account}
              trigger={
                <button type="button" className="sb-profile" aria-label={`Account menu, ${me.name}, ${me.role}`}>
                  <Avatar name={me.name} />
                  <span className="who">
                    <strong className="truncate">{me.name}</strong>
                    <span className="truncate">{me.role}</span>
                  </span>
                  <Icon of={ChevronsUpDown} className="muted" />
                </button>
              }
            />
            {named(
              "Expand sidebar  [",
              <button type="button" className="sb-toggle" onClick={toggleSidebar} aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}>
                <Icon of={collapsed ? PanelLeftOpen : PanelLeftClose} />
                <span className="label">Collapse sidebar</span>
              </button>,
            )}
          </div>
        </aside>
        {/* biome-ignore lint/a11y/noStaticElementInteractions lint/a11y/useKeyWithClickEvents: Escape closes the drawer too. */}
        <div className="sb-scrim" onClick={() => setDrawer(false)} />
        <div className="main-col" inert={open}>
          <header className="topbar">
            <button type="button" ref={menuButton} className="btn btn-ghost btn-icon menu-btn" aria-label="Open navigation" aria-expanded={open} aria-controls="sidebar" onClick={() => setDrawer(true)}>
              <Icon of={MenuIcon} />
            </button>
            <Crumbs />
            <button type="button" className="search-trigger" aria-label="Search" aria-haspopup="dialog" onClick={() => setSearching(true)}>
              <Icon of={Search} />
              <span>{searchWords(can)}</span>
              <kbd className="kbd">Ctrl K</kbd>
            </button>
            <StatusLink />
            <Tip text="Actions here can affect every business.">
              {/* biome-ignore lint/a11y/noNoninteractiveTabindex: the keyboard reaches the explanation too. */}
              <span className="env-tag" tabIndex={0}>
                <Icon of={Lock} />
                <span>Privileged</span>
              </span>
            </Tip>
            <Notifications />
            <Menu
              label="Account"
              header={accountHeader}
              items={account}
              trigger={
                <button type="button" className="top-avatar" aria-label={`Account menu for ${me.name}`}>
                  <Avatar name={me.name} />
                </button>
              }
            />
          </header>
          <main className="page" id="page" tabIndex={-1} ref={main}>
            {children}
          </main>
        </div>
      </div>
      <SearchDialog open={searching} onOpenChange={setSearching} groups={groups} />
      <ShortcutsDialog open={showingShortcuts} onOpenChange={setShowingShortcuts} groups={groups} />
    </>
  );
}

/** What waits behind a page of the menu. */
function countOf(href: string, deadJobs: number, openTickets: number) {
  if (href === "/jobs" && deadJobs > 0) return { value: deadJobs, text: plural(deadJobs, "dead job"), tone: "danger" };
  if (href === "/support" && openTickets > 0) return { value: openTickets, text: plural(openTickets, "open ticket"), tone: undefined };
  return undefined;
}

const isCurrent = (href: string, pathname: string) => pathname === href || pathname.startsWith(`${href}/`);

export const LogoTile = () => (
  <span className="logo-tile" aria-hidden="true">
    <span className="logo-mark" />
  </span>
);

function Crumbs() {
  const { crumbs } = usePageInfo();
  return (
    <nav className="crumbs" aria-label="Breadcrumb">
      <ol>
        {crumbs.map(({ label, href }, index) => (
          <Crumb key={label} first={index === 0}>
            {href ? <Link href={href}>{label}</Link> : <span aria-current="page">{label}</span>}
          </Crumb>
        ))}
      </ol>
    </nav>
  );
}
