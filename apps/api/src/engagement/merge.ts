import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { activities, tasks } from "@folio/database/schema/engagement";
import { MergeParticipants, columnMerge } from "../customers/public.js";
import { Participants } from "../platform/public.js";

/**
 * Activities and tasks on a merged contact or company move to the survivor (Customers BR-CUS-024), so its timeline holds
 * both histories. Assignees and authors stay as they were.
 */
@Injectable()
export class EngagementMerge implements OnModuleInit {
  constructor(@Inject(Participants) private readonly participants: Participants) {}

  onModuleInit() {
    const activity = { records: "ACTIVITIES" as const, table: activities, id: activities.id, workspaceId: activities.workspaceId, version: activities.version, updatedAt: activities.updatedAt };
    const task = { records: "TASKS" as const, table: tasks, id: tasks.id, workspaceId: tasks.workspaceId, version: tasks.version, updatedAt: tasks.updatedAt };
    for (const impl of [
      columnMerge({ ...activity, name: "engagement.contact-activities", entity: "CONTACT", column: activities.contactId }),
      columnMerge({ ...activity, name: "engagement.company-activities", entity: "COMPANY", column: activities.companyId }),
      columnMerge({ ...task, name: "engagement.contact-tasks", entity: "CONTACT", column: tasks.contactId }),
      columnMerge({ ...task, name: "engagement.company-tasks", entity: "COMPANY", column: tasks.companyId }),
    ]) {
      this.participants.register(MergeParticipants, { name: impl.name, impl });
    }
  }
}
