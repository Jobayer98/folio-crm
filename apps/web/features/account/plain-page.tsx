import type { ReactNode } from "react";

/** A page about the account without a workspace around it. `actions` stand at the right of its top bar. */
export function PlainPage({ back, actions, children }: { back?: ReactNode; actions: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-h-svh flex-col bg-surface text-sm text-ink">
      <header className="flex min-h-header items-center justify-between gap-3 border-b border-border-subtle px-4 md:px-6">
        <div className="min-w-0">{back}</div>
        {actions}
      </header>
      <main className="mx-auto w-full max-w-content min-w-0 flex-1 px-4 pt-6 pb-12 md:px-6 lg:pt-7">{children}</main>
    </div>
  );
}
