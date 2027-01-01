import type { FieldDescriptor } from "@folio/contracts/analytics";
import { teamReportColumnsFor, type TeamReportColumn, type TeamReportQuery } from "@folio/contracts/reports";
import { Inject, Injectable } from "@nestjs/common";
import { ConversationReports } from "../communication/public.js";
import { EngagementReports, type MemberActivities, type MemberTasks } from "../engagement/public.js";
import { LeadReports, type MemberLeads } from "../leads/public.js";
import { Database } from "../platform/public.js";
import { SalesReports, type MemberDeals } from "../sales/public.js";
import { MemberDirectory, can, reportMembers, workspaceSettings, type ActorContext, type ReportMember } from "../tenancy/public.js";
import type { TeamReport, TeamReportMember } from "./report-types.js";

/** Whoever may read one of these may open the report; each part needs its own read. */
export const teamReportPermissions = ["leads.read", "deals.read"] as const;

/** What each owner counted for the members, or null for a part the viewer may not read. A member without any is absent. */
export interface TeamFigures {
  leads: ReadonlyMap<string, MemberLeads> | null;
  deals: ReadonlyMap<string, MemberDeals> | null;
  activities: ReadonlyMap<string, MemberActivities> | null;
  tasks: ReadonlyMap<string, MemberTasks> | null;
  firstResponses: ReadonlyMap<string, number> | null;
}

/** A share of a whole to four decimals, or null when the whole is empty. */
export const rate = (part: number, whole: number) => (whole === 0 ? null : Number((part / whole).toFixed(4)));

/**
 * The report's rows, by name. An active member without any figure keeps a row of zeros, so that a comparison misses
 * nobody; a deactivated one is listed only for what they did.
 */
export function teamRows(members: readonly ReportMember[], names: ReadonlyMap<string, string>, figures: TeamFigures): TeamReportMember[] {
  const rows = members.map(({ membershipId, active }): TeamReportMember => {
    const leads = figures.leads && (figures.leads.get(membershipId) ?? { assigned: 0, assignedConverted: 0, converted: 0 });
    const deals = figures.deals && (figures.deals.get(membershipId) ?? { won: 0, wonValue: "0.00", lost: 0 });
    const activities = figures.activities && (figures.activities.get(membershipId) ?? { calls: 0, emails: 0, meetings: 0, notes: 0 });
    return {
      membershipId,
      name: names.get(membershipId) ?? "Unknown member",
      active,
      leads: leads && { assigned: leads.assigned, converted: leads.converted, conversionRate: rate(leads.assignedConverted, leads.assigned) },
      deals: deals && { won: deals.won, wonValue: deals.wonValue, lost: deals.lost, winRate: rate(deals.won, deals.won + deals.lost) },
      activities: activities && { total: activities.calls + activities.emails + activities.meetings + activities.notes, ...activities },
      tasks: figures.tasks && (figures.tasks.get(membershipId) ?? { completed: 0, overdue: 0 }),
      medianFirstResponseMinutes: figures.firstResponses?.get(membershipId) ?? null,
    };
  });
  return rows
    .filter((row) => row.active || hasFigures(row))
    .sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }) || (a.membershipId < b.membershipId ? -1 : 1));
}

function hasFigures({ leads, deals, activities, tasks, medianFirstResponseMinutes }: TeamReportMember): boolean {
  const counts = [leads?.assigned, leads?.converted, deals?.won, deals?.lost, activities?.total, tasks?.completed, tasks?.overdue];
  return medianFirstResponseMinutes !== null || counts.some((count) => Boolean(count));
}

/** The export's columns for a member, as a list's fields: nothing to filter or sort by. */
export function teamReportFields(actor: ActorContext): FieldDescriptor[] {
  return teamReportColumnsFor((permission) => can(actor, permission)).map(({ key, label, type }) => ({
    key,
    label,
    type,
    source: "COLUMN",
    operators: [],
    filterable: false,
    sortable: false,
  }));
}

const percentage = (share: number | null | undefined) => (share === null || share === undefined ? null : Number((share * 100).toFixed(2)));
const cells: Record<TeamReportColumn, (row: TeamReportMember) => string | number | null | undefined> = {
  member: (row) => row.membershipId,
  leadsAssigned: (row) => row.leads?.assigned,
  leadsConverted: (row) => row.leads?.converted,
  conversionRate: (row) => percentage(row.leads?.conversionRate),
  dealsWon: (row) => row.deals?.won,
  wonValue: (row) => row.deals?.wonValue,
  dealsLost: (row) => row.deals?.lost,
  winRate: (row) => percentage(row.deals?.winRate),
  activities: (row) => row.activities?.total,
  calls: (row) => row.activities?.calls,
  emails: (row) => row.activities?.emails,
  meetings: (row) => row.activities?.meetings,
  notes: (row) => row.activities?.notes,
  tasksCompleted: (row) => row.tasks?.completed,
  tasksOverdue: (row) => row.tasks?.overdue,
  firstResponse: (row) => row.medianFirstResponseMinutes,
};
/** One member's values for the export's columns, in their order; null where there is nothing to say. */
export function teamReportCells(row: TeamReportMember, keys: readonly string[]): Array<string | number | null> {
  return keys.map((key) => {
    if (!Object.hasOwn(cells, key)) throw new Error(`Unknown export field: ${key}`);
    return cells[key as TeamReportColumn](row) ?? null;
  });
}

/** The members' work side by side (BR-ANL-015, BR-ANL-016): Tenancy says whose rows there are, each owner counts its own records. */
@Injectable()
export class TeamReports {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(MemberDirectory) private readonly directory: MemberDirectory,
    @Inject(LeadReports) private readonly leads: LeadReports,
    @Inject(SalesReports) private readonly sales: SalesReports,
    @Inject(EngagementReports) private readonly engagement: EngagementReports,
    @Inject(ConversationReports) private readonly conversations: ConversationReports,
  ) {}

  /** 404 for a team the workspace does not have. */
  async read(actor: ActorContext, { from, to, teamId }: TeamReportQuery): Promise<TeamReport> {
    const { members, settings } = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => ({
      members: await reportMembers(tx, actor, teamReportPermissions, teamId),
      settings: await workspaceSettings(tx, actor.workspaceId),
    }));
    const ids = members.map((member) => member.membershipId);
    const period = { from, to };
    // One after the other, so that one reader holds a single database connection.
    const figures: TeamFigures = {
      leads: can(actor, "leads.read") ? await this.leads.byMember(actor, ids, period) : null,
      deals: can(actor, "deals.read") ? await this.sales.byMember(actor, ids, period) : null,
      activities: can(actor, "activities.read") ? await this.engagement.activitiesByMember(actor, ids, period) : null,
      tasks: can(actor, "tasks.read") ? await this.engagement.tasksByMember(actor, ids, period) : null,
      firstResponses: can(actor, "conversations.read") ? await this.conversations.firstResponses(actor, ids, period) : null,
    };
    const names = new Map([...(await this.directory.describeMembers(actor, ids))].map(([id, summary]) => [id, summary.name]));
    return { period: { from, to, timezone: settings.timezone }, currency: settings.currency, members: teamRows(members, names, figures) };
  }
}
