"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { cn } from "../../lib/cn";
import { settingsPages, useWorkspaceId } from "./app-shell";
import { useMembership, useSuspended } from "./queries";

/** The settings heading and its sections as tabs under it. The tabs scroll sideways on narrow screens. */
export function SettingsNav() {
  const workspaceId = useWorkspaceId();
  const pathname = usePathname();
  const membership = useMembership(workspaceId).data;
  const permissions = membership?.permissions;
  const pages = settingsPages.filter(
    (page) =>
      (!page.permission || [page.permission].flat().some((permission) => permissions?.includes(permission))) &&
      (!page.needsBilling || membership?.billingEnabled),
  );
  // On a narrow screen the row scrolls; the open section's tab must not stay outside it.
  const row = useRef<HTMLElement>(null);
  const shown = pages.length;
  // biome-ignore lint/correctness/useExhaustiveDependencies: run again when the section or the tabs change.
  useEffect(() => {
    row.current?.querySelector("[aria-current]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [pathname, shown]);
  // Of a suspended workspace only single pages are open, and the frame around them leads back.
  if (useSuspended(workspaceId)) return null;
  return (
    <div className="mb-6 grid max-w-work gap-4">
      <h1 className="m-0 text-xl font-semibold tracking-tight text-ink">Settings</h1>
      <nav ref={row} aria-label="Settings" className="overflow-x-auto border-b border-border-subtle [scrollbar-width:none]">
      <ul className="m-0 flex min-w-max list-none gap-6 p-0">
        {pages.map((page) => {
          const href = `/w/${workspaceId}/settings${page.href}`;
          // A section stays current on its own sub-pages, such as one connection under Integrations.
          const records = page.also && `/w/${workspaceId}/settings${page.also.href}/`;
          const active = pathname === href || (page.href !== "" && pathname.startsWith(`${href}/`)) || Boolean(records && pathname.startsWith(records));
          return (
            <li key={page.label}>
              <Link
                href={href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "-mb-px inline-flex h-10 items-center border-b-2 border-transparent text-sm font-medium text-ink-muted no-underline transition-colors duration-(--motion-fast) ease-standard hover:text-ink motion-reduce:transition-none",
                  active && "border-action text-ink hover:text-ink",
                )}
              >
                {page.label}
              </Link>
            </li>
          );
        })}
      </ul>
      </nav>
    </div>
  );
}
