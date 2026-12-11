import type { ReactNode } from "react";

/**
 * A page's title row: the heading and one line of context on the left, the page's actions on the right. `level` 2 is
 * for a section that sits under its own page heading, such as a settings tab under "Settings".
 */
export function PageHeader({
  title,
  description,
  actions,
  level = 1,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  level?: 1 | 2;
}) {
  const Heading = level === 1 ? "h1" : "h2";
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
      <div className="grid min-w-0 gap-1">
        <Heading
          className={
            level === 1
              ? "m-0 text-xl font-semibold tracking-tight text-ink [overflow-wrap:anywhere]"
              : "m-0 text-base font-semibold text-ink [overflow-wrap:anywhere]"
          }
        >
          {title}
        </Heading>
        {description && <p className="m-0 text-sm text-ink-muted">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap gap-2">{actions}</div>}
    </div>
  );
}
