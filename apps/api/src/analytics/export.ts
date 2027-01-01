import { teamReportQuery } from "@folio/contracts/reports";
import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { ExportParticipants, Participants, invalid } from "../platform/public.js";
import { TeamReports, teamReportCells, teamReportFields } from "./team-report.js";

/** Registers the team report with Data transfer's exports: the same rows as on the page, read as the exporting member. */
@Injectable()
export class TeamReportExport implements OnModuleInit {
  constructor(
    @Inject(Participants) private readonly participants: Participants,
    @Inject(TeamReports) private readonly reports: TeamReports,
  ) {}

  onModuleInit() {
    this.participants.register(ExportParticipants, {
      name: "analytics.team-report",
      impl: {
        entity: "TEAM_REPORT",
        fields: async (actor) => teamReportFields(actor),
        page: async (actor, body, keys) => {
          const query = teamReportQuery.safeParse(body.report);
          if (!query.success) throw invalid(query.error);
          const { members } = await this.reports.read(actor, query.data);
          return { rows: members.map((row) => teamReportCells(row, keys)), references: new Map(), nextCursor: null, total: members.length };
        },
      },
    });
  }
}
