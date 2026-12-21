/** What a member without `integrations.read` sees at an Integrations address: the same as for any hidden page. */
export function HiddenPage() {
  return (
    <div className="grid justify-items-center gap-2 rounded-surface border border-border-subtle bg-surface px-6 py-10 text-center">
      <h1 className="m-0 text-base font-semibold text-ink">Page not found</h1>
      <p className="m-0 text-sm text-ink-muted">The address may be mistyped, or you don't have access to this page.</p>
    </div>
  );
}
