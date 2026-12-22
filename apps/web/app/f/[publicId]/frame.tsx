import type { ReactNode } from "react";
import { Logo } from "../../../features/auth/logo";

/** The page around a form: a card under the logo, or the form alone inside another site's page. */
export function FormFrame({ embedded = false, children }: { embedded?: boolean; children: ReactNode }) {
  if (embedded) return <main className="p-4 [--control-height:2.75rem]">{children}</main>;
  return (
    <div className="grid min-h-svh content-start justify-items-center gap-6 bg-surface-subtle px-4 py-8 [--control-height:2.75rem] md:py-12">
      <Logo className="auth-logo" />
      <main className="w-full max-w-128 min-w-0 rounded-surface border border-border-subtle bg-surface p-6 md:p-8">{children}</main>
    </div>
  );
}
