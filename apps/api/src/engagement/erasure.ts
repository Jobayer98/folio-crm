import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { activities, reminders, tasks } from "@folio/database/schema/engagement";
import { ErasurePurgers, Participants, deleteWorkspaceRows } from "../platform/public.js";

// Reminders name their tasks.
const tables = [reminders, tasks, activities];

/** A workspace's erasure removes its activities, tasks and reminders, before the records they are about. */
@Injectable()
export class EngagementErasure implements OnModuleInit {
  constructor(@Inject(Participants) private readonly participants: Participants) {}

  onModuleInit() {
    const name = "engagement.workspace";
    this.participants.register(ErasurePurgers, {
      name,
      impl: { name, purge: (tx, workspaceId, limit) => deleteWorkspaceRows(tx, tables, workspaceId, limit) },
    });
  }
}
