import { ticketPriorities, type TicketPriority } from "@folio/contracts/tickets";
import type { SupportReportQuery } from "@folio/contracts/reports";
import { tickets } from "@folio/database/schema/support";
import { Inject, Injectable } from "@nestjs/common";
import { and, eq, sql, type SQL } from "drizzle-orm";
import { Database, endOfDay, startOfDay } from "../platform/public.js";
import { MemberDirectory, workspaceSettings, type ActorContext } from "../tenancy/public.js";
import { ticketScope } from "./scope.js";

/** One of the two targets over a group of tickets. */
export interface TargetFigures {
  count: number;
  medianMinutes: number | null;
  met: number;
  missed: number;
  /** Of the targets that are decided; null when none is. */
  metRate: number | null;
}
export interface TicketFigures {
  tickets: number;
  firstResponse: TargetFigures;
  resolution: TargetFigures;
  slaMetRate: number | null;
}
export interface SupportFigures {
  timezone: string;
  totals: TicketFigures;
  byPriority: Array<{ priority: TicketPriority } & TicketFigures>;
  byAssignee: Array<{ membershipId: string | null; name: string | null } & TicketFigures>;
}

/** What the database counts for one group. */
export interface ReportRow {
  grouping: "ALL" | "PRIORITY" | "ASSIGNEE";
  priority: TicketPriority | null;
  assignee: string | null;
  tickets: number;
  answered: number;
  answerMinutes: number | null;
  answerMet: number;
  answerMissed: number;
  resolved: number;
  resolveMinutes: number | null;
  resolveMet: number;
  resolveMissed: number;
}

/** A share of a whole to four decimals, or null when the whole is empty. */
const rate = (part: number, whole: number) => (whole === 0 ? null : Number((part / whole).toFixed(4)));

const nothing = { tickets: 0, answered: 0, answerMinutes: null, answerMet: 0, answerMissed: 0, resolved: 0, resolveMinutes: null, resolveMet: 0, resolveMissed: 0 };

function figuresOf(row: Omit<ReportRow, "grouping" | "priority" | "assignee">): TicketFigures {
  const target = (count: number, medianMinutes: number | null, met: number, missed: number) => ({ count, medianMinutes, met, missed, metRate: rate(met, met + missed) });
  const met = row.answerMet + row.resolveMet;
  return {
    tickets: row.tickets,
    firstResponse: target(row.answered, row.answerMinutes, row.answerMet, row.answerMissed),
    resolution: target(row.resolved, row.resolveMinutes, row.resolveMet, row.resolveMissed),
    slaMetRate: rate(met, met + row.answerMissed + row.resolveMissed),
  };
}

/** The report from its groups: every priority, the most urgent first, then the assignees with the most tickets, and the unassigned last. */
export function arrangeReport(rows: readonly ReportRow[], names: ReadonlyMap<string, { name: string }>): Omit<SupportFigures, "timezone"> {
  const ofPriority = new Map(rows.flatMap((row) => (row.grouping === "PRIORITY" && row.priority ? [[row.priority, row] as const] : [])));
  return {
    totals: figuresOf(rows.find((row) => row.grouping === "ALL") ?? nothing),
    byPriority: [...ticketPriorities].reverse().map((priority) => ({ priority, ...figuresOf(ofPriority.get(priority) ?? nothing) })),
    byAssignee: rows
      .filter((row) => row.grouping === "ASSIGNEE")
      .map((row) => ({ membershipId: row.assignee, name: row.assignee && (names.get(row.assignee)?.name ?? "Unknown member"), ...figuresOf(row) }))
      .sort(
        (a, b) =>
          Number(a.membershipId === null) - Number(b.membershipId === null) ||
          b.tickets - a.tickets ||
          (a.name ?? "").localeCompare(b.name ?? "", "en", { sensitivity: "base" }) ||
          ((a.membershipId ?? "") < (b.membershipId ?? "") ? -1 : 1),
      ),
  };
}

const counted = (condition: SQL) => sql<number>`(count(*) filter (where ${condition}))::int`;
/** Minutes as they passed. A moment that has not come counts for no median. */
const median = (until: SQL) =>
  sql<number | null>`round((percentile_cont(0.5) within group (order by extract(epoch from ${until} - ${tickets.createdAt})) / 60)::numeric, 1)::float8`;

/**
 * What of a ticket decides its targets, as a member sees it now: missed once the due time has passed, met when the work
 * was done in time. One that still runs or rests is neither, nor is the reply of a ticket solved without one. A recorded
 * miss counts also after a move to a priority without a target, or that move would hide it (BR-SUP-004).
 */
export const reportColumns = {
  tickets: sql<number>`count(*)::int`,
  answered: counted(sql`${tickets.firstRespondedAt} is not null`),
  answerMinutes: median(sql`${tickets.firstRespondedAt}`),
  answerMet: counted(sql`${tickets.firstResponseTargetMinutes} is not null and ${tickets.firstRespondedAt} is not null and ${tickets.firstResponseBreachedAt} is null`),
  answerMissed: counted(sql`(${tickets.firstResponseBreachedAt} is not null or ${tickets.firstResponseDueAt} <= statement_timestamp())`),
  resolved: counted(sql`${tickets.resolvedAt} is not null`),
  resolveMinutes: median(sql`${tickets.resolvedAt}`),
  resolveMet: counted(sql`${tickets.resolutionTargetMinutes} is not null and ${tickets.resolvedAt} is not null and ${tickets.resolutionBreachedAt} is null`),
  resolveMissed: counted(sql`(${tickets.resolutionBreachedAt} is not null or ${tickets.resolutionDueAt} <= statement_timestamp())`),
};

/** How the tickets created in a period went (BR-SUP-003, BR-SUP-004), over those the actor can see now (BR-SUP-005). */
@Injectable()
export class SupportReports {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(MemberDirectory) private readonly members: MemberDirectory,
  ) {}

  async read(actor: ActorContext, { from, to }: SupportReportQuery): Promise<SupportFigures> {
    const { timezone, rows } = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const { timezone } = await workspaceSettings(tx, actor.workspaceId);
      const rows = await tx
        .select({
          // An unassigned ticket has a null of its own, so the group says which kind it is.
          grouping: sql<ReportRow["grouping"]>`case grouping(${tickets.priority}, ${tickets.assigneeMembershipId}) when 3 then 'ALL' when 1 then 'PRIORITY' else 'ASSIGNEE' end`,
          priority: sql<TicketPriority | null>`${tickets.priority}`,
          assignee: sql<string | null>`${tickets.assigneeMembershipId}`,
          ...reportColumns,
        })
        .from(tickets)
        .where(
          and(
            eq(tickets.workspaceId, actor.workspaceId),
            sql`${tickets.createdAt} >= ${startOfDay(from, timezone)} and ${tickets.createdAt} < ${endOfDay(to, timezone)}`,
            await ticketScope(tx, actor),
          ),
        )
        .groupBy(sql`grouping sets ((), (${tickets.priority}), (${tickets.assigneeMembershipId}))`);
      return { timezone, rows };
    });
    const assignees = rows.flatMap((row) => (row.grouping === "ASSIGNEE" && row.assignee ? [row.assignee] : []));
    return { timezone, ...arrangeReport(rows, await this.members.describeMembers(actor, assignees)) };
  }
}
