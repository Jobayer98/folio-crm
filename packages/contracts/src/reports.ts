import { z } from "zod";
import { isCalendarDay } from "./analytics.js";

// Browser-safe rules for report requests (BR-ANL-008, BR-ANL-009). The web app checks a chosen period with them before
// it asks.

export const reportLimits = { days: 366, perMinute: 30 } as const;

const day = z.string({ error: "Enter a date." }).refine(isCalendarDay, "Enter a date.");
const id = (message: string) =>
  z
    .string({ error: message })
    .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, message)
    .transform((value) => value.toLowerCase());

/** The days from the first to the last, both counted. */
export const periodDays = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;

/** Why a period cannot be reported on, or null. Both dates are real calendar days. */
export function periodProblem(from: string, to: string): string | null {
  if (from > to) return "Choose an end date on or after the start date.";
  return periodDays(from, to) > reportLimits.days ? `Choose a period of at most ${reportLimits.days} days.` : null;
}

const checkPeriod = ({ from, to }: { from: string; to: string }, ctx: z.RefinementCtx) => {
  const problem = periodProblem(from, to);
  if (problem) ctx.addIssue({ code: "custom", message: problem, path: ["to"] });
};

/** `getDashboard`: whole days in the workspace time zone, both included, with an optional pipeline and owner. */
export const dashboardQuery = z
  .strictObject({
    from: day,
    to: day,
    pipelineId: id("Choose a pipeline.").optional(),
    ownerMembershipId: id("Choose a member.").optional(),
  })
  .superRefine(checkPeriod);
export type DashboardQuery = z.infer<typeof dashboardQuery>;

/** `getFunnel`: the open deals of one pipeline, as they are now. */
export const funnelQuery = z.strictObject({
  pipelineId: id("Choose a pipeline."),
  ownerMembershipId: id("Choose a member.").optional(),
});
export type FunnelQuery = z.infer<typeof funnelQuery>;

/** `getStageDuration`: the visits to a pipeline's stages that began in the period. */
export const stageDurationQuery = z
  .strictObject({
    pipelineId: id("Choose a pipeline."),
    from: day,
    to: day,
    ownerMembershipId: id("Choose a member.").optional(),
  })
  .superRefine(checkPeriod);
export type StageDurationQuery = z.infer<typeof stageDurationQuery>;

/** `getTeamReport`: each member's figures for whole days in the workspace time zone, both included, for one team or all. */
export const teamReportQuery = z
  .strictObject({ from: day, to: day, teamId: id("Choose a team.").optional() })
  .superRefine(checkPeriod);
export type TeamReportQuery = z.infer<typeof teamReportQuery>;

/**
 * The columns of an exported team report, in order, each with the permission that reads it. Whose rows there are is
 * the server's to say. Rates are percentages, so that a spreadsheet can use them as they are.
 */
export const teamReportColumns = [
  { key: "member", label: "Member", type: "membership", permission: null },
  { key: "leadsAssigned", label: "Leads assigned", type: "number", permission: "leads.read" },
  { key: "leadsConverted", label: "Leads converted", type: "number", permission: "leads.read" },
  { key: "conversionRate", label: "Conversion rate (%)", type: "number", permission: "leads.read" },
  { key: "dealsWon", label: "Deals won", type: "number", permission: "deals.read" },
  { key: "wonValue", label: "Won value", type: "money", permission: "deals.read" },
  { key: "dealsLost", label: "Deals lost", type: "number", permission: "deals.read" },
  { key: "winRate", label: "Win rate (%)", type: "number", permission: "deals.read" },
  { key: "activities", label: "Activities", type: "number", permission: "activities.read" },
  { key: "calls", label: "Calls", type: "number", permission: "activities.read" },
  { key: "emails", label: "Emails", type: "number", permission: "activities.read" },
  { key: "meetings", label: "Meetings", type: "number", permission: "activities.read" },
  { key: "notes", label: "Notes", type: "number", permission: "activities.read" },
  { key: "tasksCompleted", label: "Tasks completed", type: "number", permission: "tasks.read" },
  { key: "tasksOverdue", label: "Tasks overdue", type: "number", permission: "tasks.read" },
  { key: "firstResponse", label: "Median first response (minutes)", type: "number", permission: "conversations.read" },
] as const;
export type TeamReportColumn = (typeof teamReportColumns)[number]["key"];

/** The columns a member with these permissions can export. */
export const teamReportColumnsFor = (holds: (permission: NonNullable<(typeof teamReportColumns)[number]["permission"]>) => boolean) =>
  teamReportColumns.filter(({ permission }) => permission === null || holds(permission));

/** `getSupportReport`: the tickets created on whole days in the workspace time zone, both included. */
export const supportReportQuery = z.strictObject({ from: day, to: day }).superRefine(checkPeriod);
export type SupportReportQuery = z.infer<typeof supportReportQuery>;

export const attributionGroupings = ["source", "campaign"] as const;
export type AttributionGrouping = (typeof attributionGroupings)[number];
export const attributionLimits = { groups: 100 } as const;

/** `getAttributionReport`: the leads captured in the period, by lead source or by campaign (BR-ACQ-019). */
export const attributionReportQuery = z
  .strictObject({ from: day, to: day, groupBy: z.enum(attributionGroupings, { error: "Choose source or campaign." }) })
  .superRefine(checkPeriod);
export type AttributionReportQuery = z.infer<typeof attributionReportQuery>;
