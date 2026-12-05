import type { ReactNode } from "react";
import "./split-screen.css";

const brandLabels = {
  entry: "Welcome",
  login: "Welcome Back",
  register: "Create Account",
  verify: "Folio CRM",
  recovery: "Account recovery",
  workspaces: "Your workspaces",
  onboarding: "Set up your workspace",
  invitation: "Join a workspace",
};

export function AuthLayout({ mode, children }: { mode: keyof typeof brandLabels; children: ReactNode }) {
  return (
    <main className={`auth-screen auth-screen--${mode}`}>
      <div className="auth-brand" aria-hidden="true">
        <div className="auth-mark" />
        <p>{brandLabels[mode]}</p>
      </div>
      <div className="auth-panel">
        <div className="auth-content">{children}</div>
      </div>
    </main>
  );
}
