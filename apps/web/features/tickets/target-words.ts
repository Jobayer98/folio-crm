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

/** The one thing to know about a ticket's targets in a list: a miss, else the next one due, else how it stands. */
export function listTarget(ticket: Pick<Ticket, "firstResponse" | "resolution" | "firstRespondedAt">): TargetWords | null {
  const clocks = [
    { name: "Reply", clock: ticket.firstResponse, unanswered: ticket.firstRespondedAt === null },
    { name: "Solution", clock: ticket.resolution, unanswered: false },
  ].flatMap(({ name, clock, unanswered }) => (clock ? [{ name, clock, unanswered }] : []));
  const due = ({ clock }: { clock: TicketClock }) => (clock.dueAt ? Date.parse(clock.dueAt) : Number.POSITIVE_INFINITY);
  const running = clocks.filter(({ clock }) => clock.state === "RUNNING").sort((a, b) => due(a) - due(b));
  const shown = clocks.find(({ clock }) => clock.breachedAt) ?? running[0] ?? clocks.at(-1);
  if (!shown) return null;
  const { tone, text } = targetWords(shown.clock, shown.unanswered);
  return { tone, text: shown.clock.state === "STOPPED" && !shown.clock.breachedAt ? text : `${shown.name}: ${text.charAt(0).toLowerCase()}${text.slice(1)}` };
}
