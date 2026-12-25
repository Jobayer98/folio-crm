import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { workspaces } from "@folio/database/schema/tenancy";
import { eq } from "drizzle-orm";
import { Database, Participants, WorkHolds, type Transaction, type WorkHold } from "../platform/public.js";

/**
 * A workspace that is suspended, or whose erasure was requested, stops working in the background: no mail is read or
 * sent for it and no rule or import goes on. What waits continues when it is open again (BR-OPS-015).
 */
@Injectable()
export class ClosedWorkspaceHold implements WorkHold, OnModuleInit {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Participants) private readonly participants: Participants,
  ) {}

  onModuleInit() {
    this.participants.register(WorkHolds, { name: "tenancy.closed-workspace", impl: this });
  }

  async isHeld(workspaceId: string, tx?: Transaction): Promise<boolean> {
    if (!tx) return this.database.run({ workspaceId }, (own) => this.isHeld(workspaceId, own));
    const [row] = await tx.select({ status: workspaces.status, suspendedAt: workspaces.suspendedAt }).from(workspaces).where(eq(workspaces.id, workspaceId));
    return row?.status !== "ACTIVE" || row.suspendedAt !== null;
  }
}
