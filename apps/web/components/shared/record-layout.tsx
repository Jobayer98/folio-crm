import type { ReactNode } from "react";

/**
 * A record page's body. From 1280 px the record's facts sit in a fixed side rail and its timeline fills the main
 * column; below that both stack, facts first. Without a main column (no timeline permission) the facts take the
 * full width.
 */
export function RecordColumns({ rail, main }: { rail: ReactNode; main?: ReactNode }) {
  if (!main) return <div className="grid min-w-0 gap-5">{rail}</div>;
  return (
    <div className="grid min-w-0 gap-5 xl:grid-cols-[var(--rail-width)_minmax(0,1fr)] xl:items-start">
      <div className="grid min-w-0 gap-5">{rail}</div>
      <div className="grid min-w-0 gap-5">{main}</div>
    </div>
  );
}

/** One fact in a record's details: a quiet label above its value, or a dash when it has none. */
export function Fact({ label, children, wide }: { label: string; children: ReactNode; wide?: boolean }) {
  return (
    <div className={wide ? "min-w-0 md:col-span-2 xl:col-span-1" : "min-w-0"}>
      <dt className="text-xs text-ink-subtle">{label}</dt>
      <dd className="m-0 mt-1 text-sm text-ink [overflow-wrap:anywhere]">{children || <span className="text-ink-subtle">—</span>}</dd>
    </div>
  );
}
