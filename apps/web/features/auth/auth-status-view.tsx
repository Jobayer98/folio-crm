"use client";
import { CircleAlert, CircleCheck, Mail } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";

const icons = { success: CircleCheck, error: CircleAlert, info: Mail };

/**
 * A full-panel outcome in place of a form: link sent, email verified, password updated, link invalid or expired.
 * The message is a live region (status, or alert for errors). With `focusHeading`, focus moves to the heading when the
 * view replaces a form the user just submitted, so keyboard and screen reader users are not left on a removed button.
 */
export function AuthStatusView({
  tone,
  title,
  message,
  actions,
  children,
  focusHeading = false,
}: {
  tone: keyof typeof icons;
  title: string;
  message: ReactNode;
  actions?: ReactNode;
  /** Secondary help under the actions, such as "check your spam folder" and alternative links. */
  children?: ReactNode;
  focusHeading?: boolean;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focusHeading) heading.current?.focus();
  }, [focusHeading]);
  const Icon = icons[tone];
  return (
    <section className={`auth-status auth-status--${tone}`} aria-labelledby="auth-status-title">
      <span className="auth-status-icon" aria-hidden="true">
        <Icon />
      </span>
      <h1 id="auth-status-title" ref={heading} tabIndex={-1}>
        {title}
      </h1>
      <p className="auth-status-message" role={tone === "error" ? "alert" : "status"}>
        {message}
      </p>
      {actions && <div className="auth-actions">{actions}</div>}
      {children && <div className="auth-status-help">{children}</div>}
    </section>
  );
}
