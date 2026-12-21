"use client";
import { ChevronRight, Settings2 } from "lucide-react";
import Link from "next/link";
import { useId, useState } from "react";
import { Person } from "../../components/shared/person";
import { Button } from "../../components/ui/button";
import { cn } from "../../lib/cn";
import { formatInZone } from "../engagement/public";
import type { AuditEntry } from "./api";
import { ChangeList, recordHref, recordName, type Names } from "./change-list";
import { actionName, entityName } from "./labels";

const head = "px-4 py-2.5 font-medium";

/** The entries, each with its details behind a switch. Where a table would be squeezed, an entry is a card: the action first, then who and when. */
export function EntryTable({ rows, names, busy, onOnly }: { rows: AuditEntry[]; names: Names; busy: boolean; onOnly: ((entry: AuditEntry) => void) | undefined }) {
  return (
    <section
      aria-label="Audit log entries"
      aria-busy={busy || undefined}
      className={cn("relative min-w-0 overflow-x-auto rounded-surface border border-border-subtle bg-surface", busy && "opacity-60")}
    >
      <table className="w-full border-collapse text-left text-sm max-lg:block">
        <thead className="bg-surface-subtle text-xs font-medium text-ink-muted max-lg:sr-only">
          <tr>
            <th scope="col" className="w-10 py-2.5 pl-3">
              <span className="sr-only">Details</span>
            </th>
            <th scope="col" className={head}>
              Time
            </th>
            <th scope="col" className={head}>
              By
            </th>
            <th scope="col" className={head}>
              Action
            </th>
            <th scope="col" className={head}>
              Record
            </th>
          </tr>
        </thead>
        <tbody className="max-lg:block">
          {rows.map((entry) => (
            <Entry key={entry.id} entry={entry} names={names} onOnly={onOnly && (() => onOnly(entry))} />
          ))}
        </tbody>
      </table>
    </section>
  );
}

function Entry({ entry, names, onOnly }: { entry: AuditEntry; names: Names; onOnly: (() => void) | undefined }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const action = actionName(entry.action);
  const cell = "px-4 py-3 max-lg:col-start-2 max-lg:p-0";
  return (
    <>
      <tr className="border-t border-border-subtle align-top max-lg:grid max-lg:grid-cols-[auto_minmax(0,1fr)] max-lg:gap-x-2 max-lg:gap-y-1 max-lg:px-2 max-lg:py-3 max-lg:first:border-t-0">
        <td className="py-2 pl-3 max-lg:row-span-4 max-lg:p-0">
          <button
            type="button"
            aria-expanded={open}
            aria-controls={open ? id : undefined}
            aria-label={`Details: ${action}`}
            onClick={() => setOpen(!open)}
            className="inline-grid size-7 cursor-pointer place-items-center rounded-control border-0 bg-transparent p-0 text-ink-subtle hover:bg-surface-muted hover:text-ink max-lg:-mt-2 max-lg:size-10"
          >
            <ChevronRight
              className={cn("size-4 transition-transform duration-(--motion-fast) motion-reduce:transition-none", open && "rotate-90")}
              aria-hidden="true"
            />
          </button>
        </td>
        <td className={cn(cell, "whitespace-nowrap text-ink-muted tabular-nums max-lg:row-start-4 max-lg:text-meta")}>
          <time dateTime={entry.occurredAt}>{formatInZone(entry.occurredAt, names.zone)}</time>
        </td>
        <td className={cn(cell, "max-w-56 max-lg:row-start-3 max-lg:max-w-none")}>
          <Actor actor={entry.actor} />
        </td>
        <td className={cn(cell, "text-ink max-lg:row-start-1 max-lg:font-medium")}>{action}</td>
        <td className={cn(cell, "max-w-72 [overflow-wrap:anywhere] max-lg:row-start-2 max-lg:max-w-none")}>
          <RecordCell entry={entry} names={names} />
        </td>
      </tr>
      {open && (
        <tr id={id} className="max-lg:block">
          <td colSpan={5} className="bg-surface-subtle px-4 py-3 max-lg:block lg:pl-14">
            <div className="grid gap-3">
              <ChangeList entry={entry} names={names} />
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                {onOnly && (
                  <Button size="sm" onClick={onOnly}>
                    Only this {entityName(entry.entity.type).toLowerCase()}
                  </Button>
                )}
                {entry.requestId && <span className="text-xs text-ink-subtle [overflow-wrap:anywhere]">Reference: {entry.requestId}</span>}
              </div>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

function Actor({ actor }: { actor: AuditEntry["actor"] }) {
  if (actor.type === "SYSTEM") {
    return (
      <span className="inline-flex items-center gap-2 text-ink-muted">
        <Settings2 className="size-4" aria-hidden="true" />
        System
      </span>
    );
  }
  if (actor.type === "INTEGRATION" || actor.type === "AUTOMATION") {
    return (
      <span className="grid">
        <span className="[overflow-wrap:anywhere]">{actor.name}</span>
        <span className="text-xs text-ink-subtle">{actor.type === "INTEGRATION" ? "Integration" : "Automation rule"}</span>
      </span>
    );
  }
  return (
    <>
      <Person name={actor.name ?? "Unknown member"} />
      {actor.deactivated && <span className="text-xs text-ink-subtle"> (deactivated)</span>}
    </>
  );
}

function RecordCell({ entry, names }: { entry: AuditEntry; names: Names }) {
  const kind = entityName(entry.entity.type);
  const href = recordHref(names.workspaceId, entry.entity.type, entry.entity.id);
  const words = recordName(entry, names) ?? (href ? `Open ${kind.toLowerCase()}` : null);
  return (
    <>
      <span className="block text-meta text-ink-subtle">{kind}</span>
      {words && href ? (
        <Link href={href} className="record-link line-clamp-2">
          {words}
        </Link>
      ) : (
        <span className="line-clamp-2">{words}</span>
      )}
    </>
  );
}
