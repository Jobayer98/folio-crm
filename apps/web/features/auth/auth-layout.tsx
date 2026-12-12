import { Noto_Sans } from "next/font/google";
import type { ReactNode } from "react";
import "./split-screen.css";
import "./auth-card.css";

/** The face of the screens before a workspace. Self-hosted at build time like the app's own. */
export const authFont = Noto_Sans({ subsets: ["latin", "latin-ext"], display: "swap" });

export function Logo({ className }: { className: string }) {
  return (
    <p className={className}>
      <span className="auth-mark-tile" aria-hidden="true">
        <span className="auth-mark" />
      </span>
      <span>Folio CRM</span>
    </p>
  );
}

/**
 * The layout of the screens before a workspace other than sign in and registration (those use `AuthCard`): the logo
 * above one centred card. Used for verification, recovery, workspace choice, setup and invitations. Pass `title` (and
 * `description`) to have the layout render the page heading; views with their own heading omit it.
 */
export function AuthLayout({
  title,
  description,
  wide = false,
  children,
}: {
  title?: ReactNode;
  description?: ReactNode;
  /** A wider card, for the setup steps. */
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={`auth-screen auth-card-screen auth-solo ${authFont.className}`}>
      <Logo className="auth-logo" />
      <main className={wide ? "auth-solo-card auth-solo-card--wide" : "auth-solo-card"}>
        <div className="auth-content">
          {title !== undefined && (
            <header className="auth-header">
              <h1>{title}</h1>
              {description && <p className="auth-intro">{description}</p>}
            </header>
          )}
          {children}
        </div>
      </main>
    </div>
  );
}

/** Where the user is in workspace setup. */
export function SetupSteps({ step, label }: { step: number; label: string }) {
  return (
    <div className="setup-steps">
      <div className="setup-track" aria-hidden="true">
        {[1, 2, 3, 4].map((n) => (
          <span key={n} className={n <= step ? "setup-bar setup-bar--done" : "setup-bar"} />
        ))}
      </div>
      <p>
        Step {step} of 4: {label}
      </p>
    </div>
  );
}

/** Secondary navigation under a form or status view: a short question and one link ("New to Folio CRM? Create account"). */
export function AuthFooter({ children }: { children: ReactNode }) {
  return <p className="auth-footer">{children}</p>;
}
