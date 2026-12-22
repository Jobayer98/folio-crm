import "./logo.css";

/** The product's logo with its name. */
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
