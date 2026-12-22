import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { tasks } from "@folio/database/schema/engagement";
import { and, eq, inArray } from "drizzle-orm";
import { NotificationSubjects, Participants, type Transaction } from "../platform/public.js";
import { isAdministrator, type ActorContext } from "../tenancy/public.js";
import { describeTargets, targetOf } from "./targets.js";

/**
 * Names tasks in notifications (BR-NTF-003) as BR-ENG-014 shows them: the reader's own tasks, and others only while the
 * reader can see the task's record; an unassigned one only to Owners and Admins.
 */
@Injectable()
export class TaskSubjects implements OnModuleInit {
  constructor(@Inject(Participants) private readonly participants: Participants) {}

  onModuleInit() {
    this.participants.register(NotificationSubjects, {
      name: "engagement.task",
      impl: {
        type: "task",
        describe: async (tx: Transaction, reader: ActorContext, ids: readonly string[]) => {
          if (ids.length === 0) return [];
          const rows = await tx
            .select({
              id: tasks.id,
              title: tasks.title,
              assigneeMembershipId: tasks.assigneeMembershipId,
              leadId: tasks.leadId,
              contactId: tasks.contactId,
              companyId: tasks.companyId,
              dealId: tasks.dealId,
            })
            .from(tasks)
            .where(and(eq(tasks.workspaceId, reader.workspaceId), inArray(tasks.id, [...ids])));
          const others = rows.filter((row) => row.assigneeMembershipId !== reader.membershipId);
          const names = await describeTargets(tx, reader, others.map(targetOf));
          return rows
            .filter((row) => {
              if (row.assigneeMembershipId === reader.membershipId) return true;
              if (!row.assigneeMembershipId && !isAdministrator(reader)) return false;
              return names.visible(targetOf(row));
            })
            .map((row) => ({ id: row.id, title: row.title, href: "/tasks" }));
        },
      },
    });
  }
}
