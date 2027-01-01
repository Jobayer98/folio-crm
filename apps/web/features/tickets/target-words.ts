import { formatMinutes } from "@folio/contracts/tickets";
import type { Ticket, TicketClock } from "./api";

export interface TargetWords {
  tone: "neutral" | "warning" | "danger" | "success";
  text: string;
}

/** The part of a target from which it is pressing, the same as the warning goes out at. */
const PRESSING = 0.8;

/** Business time left, rounded up to a minute, so it never says "0 min left" before the target has passed. */
const left = ({ targetMinutes, usedSeconds }: TicketClock) => formatMinutes(Math.max(0, Math.ceil(targetMinutes - usedSeconds / 60)));

/** How much of the target is used, from 0 to 100. */
export const usedPercent = ({ targetMinutes, usedSeconds }: TicketClock) => Math.min(100, Math.round((usedSeconds / (targetMinutes * 60)) * 100));

/** How a ticket stands against one target. `unanswered`: the ticket was solved without a reply, so none was owed. */
export function targetWords(clock: TicketClock, unanswered = false): TargetWords {
  if (clock.breachedAt) return { tone: "danger", text: "Missed" };
  if (clock.state === "STOPPED") return unanswered ? { tone: "neutral", text: "Solved without a reply" } : { tone: "success", text: "Met" };
  if (clock.state === "PAUSED") return { tone: "neutral", text: `Paused, ${left(clock)} left` };
  return { tone: clock.usedSeconds >= clock.targetMinutes * 60 * PRESSING ? "warning" : "neutral", text: `${left(clock)} left` };
}

type Targets = Pick<Ticket, "firstResponse" | "resolution" | "firstRespondedAt">;
interface NamedClock {
  name: string;
  clock: TicketClock;
  unanswered: boolean;
}

/** The clock a row is about, and the running one that is due next. */
function pressing(ticket: Targets): { shown: NamedClock | undefined; next: NamedClock | undefined } {
  const clocks = [
    { name: "Reply", clock: ticket.firstResponse, unanswered: ticket.firstRespondedAt === null },
    { name: "Solution", clock: ticket.resolution, unanswered: false },
  ].flatMap(({ name, clock, unanswered }): NamedClock[] => (clock ? [{ name, clock, unanswered }] : []));
  const due = ({ clock }: NamedClock) => (clock.dueAt ? Date.parse(clock.dueAt) : Number.POSITIVE_INFINITY);
  const [next] = clocks.filter(({ clock }) => clock.state === "RUNNING").sort((a, b) => due(a) - due(b));
  return { shown: clocks.find(({ clock }) => clock.breachedAt) ?? next ?? clocks.at(-1), next };
}

function named({ name, clock, unanswered }: NamedClock): TargetWords {
  const { tone, text } = targetWords(clock, unanswered);
  return { tone, text: clock.state === "STOPPED" && !clock.breachedAt ? text : `${name}: ${text.charAt(0).toLowerCase()}${text.slice(1)}` };
}

/** The one thing to know about a ticket's targets in a list: a miss, else the next one due, else how it stands. */
export function listTarget(ticket: Targets): TargetWords | null {
  const { shown } = pressing(ticket);
  return shown ? named(shown) : null;
}

/** The time left on the target still running after one was missed, which is what a list by time left goes by. */
export function runningAfterMiss(ticket: Targets): TargetWords | null {
  const { shown, next } = pressing(ticket);
  return shown && next && next !== shown && shown.clock.breachedAt && shown.clock.state !== "RUNNING" && !next.clock.breachedAt ? named(next) : null;
}
