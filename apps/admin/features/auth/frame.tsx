import type { LucideIcon } from "lucide-react";
import { Lock, Shield } from "lucide-react";
import type { ReactNode } from "react";
import { Icon } from "../../components/ui";

/** The page around every step of signing in. */
export const AuthFrame = ({ title, intro, icon, children }: { title: string; intro: ReactNode; icon?: LucideIcon; children: ReactNode }) => (
  <div className="auth">
    <header className="auth-bar">
      <span className="auth-brand">
        <span className="logo-tile" aria-hidden="true">
          <span className="logo-mark" />
        </span>
        <span className="sb-name">
          <strong>Folio CRM</strong>
          <span>
            <Icon of={Shield} />
            Platform Admin
          </span>
        </span>
      </span>
      <span className="env-tag">
        <Icon of={Lock} />
        <span>Privileged</span>
      </span>
    </header>
    <main className="auth-main">
      <div className="auth-card">
        {icon && (
          <span className="auth-icon">
            <Icon of={icon} />
          </span>
        )}
        <h1>{title}</h1>
        <p className="auth-sub">{intro}</p>
        {children}
      </div>
      <p className="auth-note">
        Restricted to Folio platform staff. Sign-ins and actions are recorded.
        <br />
        Looking for your business workspace? Use the CRM sign-in instead.
      </p>
    </main>
  </div>
);
