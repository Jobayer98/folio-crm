import type { ReactNode } from "react";
import { Logo } from "../../features/auth/logo";

/** The page around a booking: a card under the logo, wide enough for a month beside its free times. */
export function BookingFrame({ children }: { children: ReactNode }) {
  return (
    <div className="grid min-h-svh content-start justify-items-center gap-6 bg-surface-subtle px-4 py-8 [--control-height:2.75rem] md:py-12">
      <Logo className="auth-logo" />
      <main className="w-full max-w-176 min-w-0 rounded-surface border border-border-subtle bg-surface p-5 md:p-8">{children}</main>
    </div>
  );
}

/** The server could not be asked: it says nothing about whether the address is right. */
export function BookingUnavailable({ href }: { href: string }) {
  return (
    <div className="grid justify-items-start gap-3">
      <h1 className="m-0 text-xl font-semibold text-ink">This page can't be shown right now</h1>
      <p className="m-0 text-ink-muted">Try again in a moment.</p>
      <a href={href} className="text-sm font-medium">
        Try again
      </a>
    </div>
  );
}
