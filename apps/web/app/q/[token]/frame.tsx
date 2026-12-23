import type { ReactNode } from "react";
import { Logo } from "../../../features/auth/logo";

/** The customer's page: the quote's sheet, and below it whose product shows it. */
export function QuoteFrame({ children }: { children: ReactNode }) {
  return (
    <div className="grid min-h-svh content-start justify-items-center gap-6 bg-surface-subtle px-4 py-6 [--control-height:2.75rem] md:py-12">
      <main className="w-full max-w-208 min-w-0 rounded-surface border border-border-subtle bg-surface p-5 md:p-10">{children}</main>
      <footer>
        <Logo className="auth-logo" />
      </footer>
    </div>
  );
}
