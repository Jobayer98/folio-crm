import type { SupportReportData } from "./api";

type Target = SupportReportData["totals"]["firstResponse"];

/** How many targets are decided: met or missed. */
export const decided = ({ met, missed }: Pick<Target, "met" | "missed">) => met + missed;

/** Both targets of a group together, for the figure above the tables. */
export function bothTargets({ firstResponse, resolution }: Pick<SupportReportData["totals"], "firstResponse" | "resolution">) {
  return { met: firstResponse.met + resolution.met, missed: firstResponse.missed + resolution.missed };
}

/** "80% (8 of 10)", so that a share of few cases reads as such; a dash when nothing is decided. */
export function metText(target: Target, percent: (share: number) => string): string {
  return target.metRate === null ? "—" : `${percent(target.metRate)} (${target.met} of ${decided(target)})`;
}

/** Who a row of the assignee table is about. */
export const assigneeName = ({ membershipId, name }: Pick<SupportReportData["byAssignee"][number], "membershipId" | "name">) => (membershipId === null ? "Unassigned" : (name ?? "Unknown member"));
