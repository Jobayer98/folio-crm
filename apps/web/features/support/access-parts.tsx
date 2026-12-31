import { type AccessScope, accessScopeText } from "@folio/contracts/support";
import { Check, X } from "lucide-react";
import type { ReactNode } from "react";
import { formatInZone } from "../engagement/public";
import type { SupportAccess } from "./api";

export const scopeNames = (scopes: readonly AccessScope[]) => scopes.map((scope) => accessScopeText[scope].name).join(", ");
export const firstName = ({ operatorName }: Pick<SupportAccess, "operatorName">) => operatorName.trim().split(/\s+/)[0] || "Folio";

/** What became of a request that is over, in the Owner's words. */
export function resultOf({ state, decidedAt, endedBy }: SupportAccess): string {
  if (state === "DENIED") return "Denied";
  if (state === "EXPIRED") return decidedAt ? "Ended by itself" : "Ended without an answer";
  if (state === "REVOKED") return decidedAt ? `Ended early by ${endedBy ?? "Folio"}` : "Withdrawn by Folio";
  return state === "ACTIVE" ? "Active" : "Waiting for you";
}

export const Panel = ({ title, badge, children }: { title: string; badge: ReactNode; children: ReactNode }) => (
  <section aria-label={title} className="min-w-0 rounded-surface border border-border-subtle bg-surface">
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle px-4 py-3">
      <h3 className="m-0 text-base font-semibold text-ink [overflow-wrap:anywhere]">{title}</h3>
      {badge}
    </div>
    <div className="grid min-w-0 gap-5 p-4">{children}</div>
  </section>
);

export const Facts = ({ facts }: { facts: ReadonlyArray<readonly [string, ReactNode]> }) => (
  <dl className="m-0 grid gap-x-4 gap-y-2 sm:grid-cols-[9rem_minmax(0,1fr)]">
    {facts.map(([name, value]) => (
      <div key={name} className="contents">
        <dt className="text-ink-muted">{name}</dt>
        <dd className="m-0 min-w-0 [overflow-wrap:anywhere] max-sm:mb-2">{value}</dd>
      </div>
    ))}
  </dl>
);

export const Marks = ({ title, items, allowed }: { title: string; items: readonly string[]; allowed: boolean }) => {
  const Mark = allowed ? Check : X;
  return (
    <div className="min-w-0">
      <p className="m-0 font-medium">{title}</p>
      <ul className="mt-2 mb-0 grid list-none gap-2 p-0">
        {items.map((item) => (
          <li key={item} className="grid grid-cols-[1rem_minmax(0,1fr)] gap-2">
            <Mark className={`mt-0.5 size-4 ${allowed ? "text-success" : "text-ink-subtle"}`} aria-hidden="true" />
            <span>{item}</span>
          </li>
        ))}
      </ul>
    </div>
  );
};

/** What was opened and when, the latest first. */
export const Views = ({ access: { views, viewCount }, zone }: { access: SupportAccess; zone: string }) => (
  <>
    <ul className="m-0 grid list-none gap-1.5 p-0">
      {views.map(({ scope, viewedAt }) => (
        <li key={`${scope} ${viewedAt}`} className="flex flex-wrap gap-x-3">
          <time dateTime={viewedAt} className="text-ink-muted tabular-nums">
            {formatInZone(viewedAt, zone)}
          </time>
          {accessScopeText[scope].name}
        </li>
      ))}
    </ul>
    {viewCount > views.length && (
      <p className="mt-2 mb-0 text-ink-muted">
        Showing {views.length} of {viewCount}: the latest of each part.
      </p>
    )}
  </>
);
