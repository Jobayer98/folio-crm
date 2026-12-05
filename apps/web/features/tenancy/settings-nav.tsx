"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "../../lib/cn";
import { settingsPages, useWorkspaceId } from "./app-shell";

/** Settings sub-navigation (ui-ux §11: workspace, members and teams). Scrolls sideways on narrow screens. */
export function SettingsNav() {
  const workspaceId = useWorkspaceId();
  const pathname = usePathname();
  return (
    <nav aria-label="Settings" className="-mx-1 mb-6 overflow-x-auto border-b border-border-subtle">
      <ul className="m-0 flex min-w-max list-none gap-1 p-0 px-1">
        {settingsPages.map((page) => {
          const href = `/w/${workspaceId}/settings${page.href}`;
          const active = pathname === href;
          return (
            <li key={page.label}>
              <Link
                href={href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "-mb-px inline-flex h-10 items-center border-b-2 border-transparent px-3 text-sm font-medium text-ink-muted no-underline hover:text-ink",
                  active && "border-action text-action hover:text-action",
                )}
              >
                {page.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
