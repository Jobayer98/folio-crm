import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { exportJobs, importJobs } from "@folio/database/schema/data-transfer";
import { and, eq, inArray } from "drizzle-orm";
import { NotificationSubjects, Participants, type Transaction } from "../platform/public.js";
import { isAdministrator, type ActorContext } from "../tenancy/public.js";

/**
 * Names import and export jobs in notifications (BR-NTF-003) as their lists show them: an import to its creator and to
 * Owners and Admins, an export to its creator only. The title is the file name.
 */
@Injectable()
export class DataTransferSubjects implements OnModuleInit {
  constructor(@Inject(Participants) private readonly participants: Participants) {}

  onModuleInit() {
    this.participants.register(NotificationSubjects, {
      name: "data-transfer.import",
      impl: {
        type: "import",
        describe: async (tx: Transaction, reader: ActorContext, ids: readonly string[]) => {
          if (ids.length === 0) return [];
          const rows = await tx
            .select({ id: importJobs.id, fileName: importJobs.fileName, createdBy: importJobs.createdByMembershipId })
            .from(importJobs)
            .where(and(eq(importJobs.workspaceId, reader.workspaceId), inArray(importJobs.id, [...ids])));
          return rows
            .filter((row) => row.createdBy === reader.membershipId || isAdministrator(reader))
            .map((row) => ({ id: row.id, title: row.fileName, href: "/imports" }));
        },
      },
    });
    this.participants.register(NotificationSubjects, {
      name: "data-transfer.export",
      impl: {
        type: "export",
        describe: async (tx: Transaction, reader: ActorContext, ids: readonly string[]) => {
          if (ids.length === 0) return [];
          const rows = await tx
            .select({ id: exportJobs.id, fileName: exportJobs.fileName })
            .from(exportJobs)
            .where(and(eq(exportJobs.workspaceId, reader.workspaceId), eq(exportJobs.createdByMembershipId, reader.membershipId), inArray(exportJobs.id, [...ids])));
          return rows.map((row) => ({ id: row.id, title: row.fileName, href: "/exports" }));
        },
      },
    });
  }
}
