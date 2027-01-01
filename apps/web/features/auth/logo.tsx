"use client";
import { usePlatform } from "../../lib/platform-context";
import "./logo.css";

/** The product's logo with its name. */
export function Logo({ className }: { className: string }) {
  return (
    <p className={className}>
      <span className="auth-mark-tile" aria-hidden="true">
        <span className="auth-mark" />
      </span>
      <span>{usePlatform().productName}</span>
    </p>
  );
}

/** The logo on pages a business shows to its own customers, unless an operator left it out. */
export const PublicPageLogo = () => (usePlatform().poweredBy ? <Logo className="auth-logo" /> : null);
