import type { TeamReportData } from "./api";

type Row = TeamReportData["members"][number];
/** The groups of columns; one the viewer may not read, or that says nothing for anyone, is left out. */
export type TeamPart = "leads" | "deals" | "activities" | "tasks" | "firstResponse";

export function shownParts(rows: readonly Row[]): Set<TeamPart> {
  const parts = new Set<TeamPart>();
  for (const part of ["leads", "deals", "activities", "tasks"] as const) if (rows.some((row) => row[part] !== null)) parts.add(part);
  if (rows.some((row) => row.medianFirstResponseMinutes !== null)) parts.add("firstResponse");
  return parts;
}

/** Whether the member has anything to show; without it for anyone, the report is empty rather than a table of zeros. */
export function hasWork({ leads, deals, activities, tasks, medianFirstResponseMinutes }: Row): boolean {
  const counts = [leads?.assigned, leads?.converted, deals?.won, deals?.lost, activities?.total, tasks?.completed, tasks?.overdue];
  return medianFirstResponseMinutes !== null || counts.some((count) => Boolean(count));
}
