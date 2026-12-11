"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "../../lib/cn";
import { settingsPages, useWorkspaceId } from "./app-shell";

/** The settings heading and its sections as tabs under it. The tabs scroll sideways on narrow screens. */
export function SettingsNav() {
  const workspaceId = useWorkspaceId();
  const pathname = usePathname();
  return (
    <div className="mb-6 grid max-w-work gap-4">
      <h1 className="m-0 text-xl font-semibold tracking-tight text-ink">Settings</h1>
      <nav aria-label="Settings" className="overflow-x-auto border-b border-border-subtle [scrollbar-width:none]">
      <ul className="m-0 flex min-w-max list-none gap-6 p-0">
        {settingsPages.map((page) => {
          const href = `/w/${workspaceId}/settings${page.href}`;
          const active = pathname === href;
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
