import { formatMinutes } from "@folio/contracts/tickets";
import { Badge } from "../../components/ui/badge";
import { cn } from "../../lib/cn";
import { formatInZone } from "../engagement/public";
import type { Ticket, TicketClock } from "./api";
import { listTarget, runningAfterMiss, targetWords, usedPercent } from "./target-words";

const textTone = { neutral: "text-ink-muted", warning: "text-warning", danger: "text-danger", success: "text-success" } as const;
const barTone = { neutral: "bg-action", warning: "bg-warning", danger: "bg-danger", success: "bg-success" } as const;

/** How a ticket stands against its targets; nothing when it has none. */
export function TicketTargets({ ticket, zone }: { ticket: Ticket; zone: string }) {
  if (!ticket.firstResponse && !ticket.resolution) return null;
  return (
    <section aria-labelledby="ticket-targets" className="min-w-0 rounded-surface border border-border-subtle bg-surface p-5">
      <h2 id="ticket-targets" className="m-0 mb-4 text-sm font-semibold">
        Targets
      </h2>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-1">
        {ticket.firstResponse && <Target id="ticket-target-reply" name="First reply" clock={ticket.firstResponse} unanswered={ticket.firstRespondedAt === null} zone={zone} />}
        {ticket.resolution && <Target id="ticket-target-solution" name="Solution" clock={ticket.resolution} zone={zone} />}
      </div>
      <p className="m-0 mt-4 text-xs text-ink-muted">Counted in your workspace's business hours.</p>
    </section>
  );
}

function Target({ id, name, clock, unanswered, zone }: { id: string; name: string; clock: TicketClock; unanswered?: boolean; zone: string }) {
  const { tone, text } = targetWords(clock, unanswered);
  const percent = usedPercent(clock);
  const moment = clock.breachedAt ?? (clock.state === "RUNNING" ? clock.dueAt : null);
  return (
    <div className="grid min-w-0 content-start gap-1.5 text-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <span id={id} className="text-ink">
          {name}
        </span>
        <span className={cn("tabular-nums", textTone[tone])}>
          {text} <span className="text-ink-muted">of {formatMinutes(clock.targetMinutes)}</span>
        </span>
      </div>
      <div
        role="progressbar"
        aria-labelledby={id}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-valuetext={`${text}, ${percent}% of ${formatMinutes(clock.targetMinutes)} used`}
        className="h-1.5 overflow-hidden rounded-full bg-surface-muted"
      >
        <div className={cn("h-full rounded-full", barTone[tone])} style={{ width: `${percent}%` }} />
      </div>
      {moment && (
        <span className="text-xs text-ink-muted">
          {clock.breachedAt ? "Was due " : "Due "}
          <time dateTime={moment}>{formatInZone(moment, zone)}</time>
        </span>
      )}
    </div>
  );
}

/** The target that matters most now, for a row of the list. `compact` leaves out the dash of a ticket without one. */
export function TargetBadge({ ticket, compact }: { ticket: Ticket; compact?: boolean }) {
  const words = listTarget(ticket);
  const next = runningAfterMiss(ticket);
  if (words) {
    return (
      <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
        <Badge tone={words.tone}>{words.text}</Badge>
        {next && <span className={cn("text-xs tabular-nums", textTone[next.tone])}>{next.text}</span>}
      </span>
    );
  }
  return compact ? null : (
    <span className="text-ink-subtle">
      <span aria-hidden="true">–</span>
      <span className="sr-only">No target</span>
    </span>
  );
}
