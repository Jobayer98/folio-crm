import { ticketTargets, type TicketPriority, type TicketStatus, type TicketTarget } from "@folio/contracts/tickets";
import type { tickets } from "@folio/database/schema/support";
import type { BusinessCalendar } from "./business-time.js";

// A ticket's two clocks (BR-SUP-003, BR-SUP-004), without a database: when they run, what they count and who is told.

/** The part of a target after which a warning goes out. */
const WARN_AT = 0.8;

export interface Clock {
  /** The business time allowed; null without a target. */
  targetMinutes: number | null;
  /** Business time counted before `runningSince`. */
  usedSeconds: number;
  runningSince: Date | null;
  dueAt: Date | null;
  warnAt: Date | null;
  warnedAt: Date | null;
  breachedAt: Date | null;
}
export type Clocks = Record<TicketTarget, Clock>;
export type PriorityTargets = Partial<Record<TicketPriority, Record<TicketTarget, number | null>>>;

/** What the clocks go by, read in the unit of work that changes a ticket. */
export interface ClockRules {
  now: Date;
  /** Null until the workspace has set its business hours; without them nothing can be counted. */
  calendar: BusinessCalendar | null;
  targets: PriorityTargets;
}

type Columns = typeof tickets.$inferSelect;
const prefixOf = { FIRST_RESPONSE: "firstResponse", RESOLUTION: "resolution" } as const;
type ClockColumns = Pick<
  Columns,
  { [T in TicketTarget]: `${(typeof prefixOf)[T]}${Capitalize<keyof Clock>}` }[TicketTarget]
>;

export const clocksOf = (row: ClockColumns): Clocks => ({
  FIRST_RESPONSE: {
    targetMinutes: row.firstResponseTargetMinutes,
    usedSeconds: row.firstResponseUsedSeconds,
    runningSince: row.firstResponseRunningSince,
    dueAt: row.firstResponseDueAt,
    warnAt: row.firstResponseWarnAt,
    warnedAt: row.firstResponseWarnedAt,
    breachedAt: row.firstResponseBreachedAt,
  },
  RESOLUTION: {
    targetMinutes: row.resolutionTargetMinutes,
    usedSeconds: row.resolutionUsedSeconds,
    runningSince: row.resolutionRunningSince,
    dueAt: row.resolutionDueAt,
    warnAt: row.resolutionWarnAt,
    warnedAt: row.resolutionWarnedAt,
    breachedAt: row.resolutionBreachedAt,
  },
});

/** The clocks as columns, with the moment the next notice is due. */
export const columnsOf = ({ FIRST_RESPONSE: first, RESOLUTION: resolution }: Clocks): ClockColumns & Pick<Columns, "nextAlertAt"> => ({
  firstResponseTargetMinutes: first.targetMinutes,
  firstResponseUsedSeconds: first.usedSeconds,
  firstResponseRunningSince: first.runningSince,
  firstResponseDueAt: first.dueAt,
  firstResponseWarnAt: first.warnAt,
  firstResponseWarnedAt: first.warnedAt,
  firstResponseBreachedAt: first.breachedAt,
  resolutionTargetMinutes: resolution.targetMinutes,
  resolutionUsedSeconds: resolution.usedSeconds,
  resolutionRunningSince: resolution.runningSince,
  resolutionDueAt: resolution.dueAt,
  resolutionWarnAt: resolution.warnAt,
  resolutionWarnedAt: resolution.warnedAt,
  resolutionBreachedAt: resolution.breachedAt,
  nextAlertAt: nextAlert({ FIRST_RESPONSE: first, RESOLUTION: resolution }),
});

/** What of a ticket decides which clocks run. */
export interface ClockState {
  status: TicketStatus;
  priority: TicketPriority;
  answered: boolean;
}

/**
 * The first response is awaited until a member replies, also while the ticket is Pending; a ticket solved without a
 * reply waits for none. The resolution clock rests while the customer is awaited.
 */
export function runs(target: TicketTarget, { status, answered }: Pick<ClockState, "status" | "answered">): boolean {
  if (status === "NEW" || status === "OPEN") return target === "RESOLUTION" || !answered;
  return status === "PENDING" && target === "FIRST_RESPONSE" && !answered;
}

/** The target in force for a priority. Without business hours there is none, so none is missed before they are set. */
const targetFor = ({ calendar, targets }: ClockRules, priority: TicketPriority, target: TicketTarget) => (calendar ? (targets[priority]?.[target] ?? null) : null);

/** Works out again when a running clock reaches its target, from when it last started. */
function scheduled(clock: Clock, calendar: BusinessCalendar | null): Clock {
  const { runningSince, targetMinutes, usedSeconds } = clock;
  if (!runningSince || targetMinutes === null || !calendar) return { ...clock, dueAt: null, warnAt: null };
  return {
    ...clock,
    dueAt: calendar.after(runningSince, targetMinutes * 60 - usedSeconds),
    warnAt: calendar.after(runningSince, Math.round(targetMinutes * 60 * WARN_AT) - usedSeconds),
  };
}

/** After the business hours or the time zone changed: the time since a clock last started counts in the new ones. */
export const reschedule = (clocks: Clocks, calendar: BusinessCalendar | null): Clocks => ({
  FIRST_RESPONSE: scheduled(clocks.FIRST_RESPONSE, calendar),
  RESOLUTION: scheduled(clocks.RESOLUTION, calendar),
});

const unset: Clock = { targetMinutes: null, usedSeconds: 0, runningSince: null, dueAt: null, warnAt: null, warnedAt: null, breachedAt: null };

/** The clocks of a new ticket, which start with it. */
export function startClocks(state: ClockState, rules: ClockRules): Clocks {
  const start = (target: TicketTarget) =>
    scheduled({ ...unset, targetMinutes: targetFor(rules, state.priority, target), runningSince: runs(target, state) ? rules.now : null }, rules.calendar);
  return { FIRST_RESPONSE: start("FIRST_RESPONSE"), RESOLUTION: start("RESOLUTION") };
}

/**
 * What a change of a ticket does to its clocks. Another priority brings its own target, except for a first response
 * already given and a ticket already solved: what is done is judged by what was promised. A target that had passed stays
 * missed, whatever the change; `missed` names those nobody recorded yet.
 */
export function moveClocks(clocks: Clocks, before: ClockState, after: ClockState, rules: ClockRules): { clocks: Clocks; missed: TicketTarget[] } {
  const missed: TicketTarget[] = [];
  const solved = after.status === "RESOLVED" || after.status === "CLOSED";
  const move = (target: TicketTarget): Clock => {
    let clock = clocks[target];
    const running = runs(target, after);
    const retargeted = before.priority !== after.priority && !solved && !(target === "FIRST_RESPONSE" && before.answered);
    if (running === Boolean(clock.runningSince) && !retargeted) return clock;
    if (!clock.breachedAt && clock.dueAt && clock.dueAt <= rules.now) {
      clock = { ...clock, breachedAt: clock.dueAt };
      missed.push(target);
    }
    if (!running && clock.runningSince) {
      const counted = rules.calendar?.secondsBetween(clock.runningSince, rules.now) ?? 0;
      clock = { ...clock, usedSeconds: clock.usedSeconds + counted, runningSince: null };
    } else if (running && !clock.runningSince) {
      clock = { ...clock, runningSince: rules.now };
    }
    if (retargeted) {
      clock = { ...clock, targetMinutes: targetFor(rules, after.priority, target) };
      // A resting clock has no due time, so no round would find that it has already used more than the new target.
      if (!running && !clock.breachedAt && clock.targetMinutes !== null && clock.usedSeconds >= clock.targetMinutes * 60) {
        clock = { ...clock, breachedAt: rules.now };
        missed.push(target);
      }
    }
    return scheduled(clock, rules.calendar);
  };
  return { clocks: { FIRST_RESPONSE: move("FIRST_RESPONSE"), RESOLUTION: move("RESOLUTION") }, missed };
}

export interface Alert {
  target: TicketTarget;
  kind: "WARNING" | "BREACH";
  /** When the moment came, which may be before it was noticed. */
  at: Date;
}

/**
 * The notices due by now, each given once (BR-SUP-004), and the clocks that remember them. When a target is already
 * missed by the time somebody looks, its warning has no use any more.
 */
export function takeAlerts(clocks: Clocks, now: Date): { clocks: Clocks; alerts: Alert[] } {
  const alerts: Alert[] = [];
  const take = (target: TicketTarget): Clock => {
    const clock = clocks[target];
    const { dueAt, warnAt, warnedAt, breachedAt } = clock;
    if (breachedAt) return clock;
    if (dueAt && dueAt <= now) {
      alerts.push({ target, kind: "BREACH", at: dueAt });
      return { ...clock, breachedAt: dueAt };
    }
    if (warnedAt || !warnAt || warnAt > now) return clock;
    alerts.push({ target, kind: "WARNING", at: warnAt });
    return { ...clock, warnedAt: now };
  };
  return { clocks: { FIRST_RESPONSE: take("FIRST_RESPONSE"), RESOLUTION: take("RESOLUTION") }, alerts };
}

/** The first moment anybody is to be told about, or null. */
export function nextAlert(clocks: Clocks): Date | null {
  const moments = ticketTargets.flatMap((target) => {
    const { breachedAt, warnedAt, warnAt, dueAt } = clocks[target];
    return breachedAt ? [] : ((warnedAt ? dueAt : (warnAt ?? dueAt)) ?? []);
  });
  return moments.length ? new Date(Math.min(...moments.map((moment) => moment.getTime()))) : null;
}

/**
 * Whether members hear about a moment. Nobody is told about what came while the workspace was suspended or could not
 * use tickets; the miss is recorded all the same.
 */
export const isTold = (at: Date, workspace: { suspended: boolean; reactivatedAt: Date | null; open: boolean }) =>
  workspace.open && !workspace.suspended && (workspace.reactivatedAt === null || at >= workspace.reactivatedAt);

export interface ClockView {
  state: "RUNNING" | "PAUSED" | "STOPPED";
  targetMinutes: number;
  usedSeconds: number;
  dueAt: string | null;
  breachedAt: string | null;
}

/** A clock as members see it now, or null without a target. A target that has just passed shows as missed at once. */
export function clockView(target: TicketTarget, clock: Clock, status: TicketStatus, { calendar, now }: Pick<ClockRules, "calendar" | "now">): ClockView | null {
  const { targetMinutes, runningSince, dueAt } = clock;
  if (targetMinutes === null) return null;
  const breachedAt = clock.breachedAt ?? (dueAt && dueAt <= now ? dueAt : null);
  return {
    state: runningSince ? "RUNNING" : target === "RESOLUTION" && status === "PENDING" ? "PAUSED" : "STOPPED",
    targetMinutes,
    usedSeconds: clock.usedSeconds + (runningSince && calendar ? calendar.secondsBetween(runningSince, now) : 0),
    dueAt: dueAt?.toISOString() ?? null,
    breachedAt: breachedAt?.toISOString() ?? null,
  };
}
