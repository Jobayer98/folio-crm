import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import {
  customRoleGrants,
  customRoles,
  departments,
  invitations,
  reassignmentJobs,
  recordShares,
  teamMembers,
  teams,
  workspaceMemberships as memberships,
  workspaces,
} from "@folio/database/schema/tenancy";
import { and, eq, sql } from "drizzle-orm";
import { auditErasure } from "../audit/public.js";
import { requestWorkspaceErasedMail } from "../auth/public.js";
import { ErasurePurgers, ErasureTargets, Participants, deleteWorkspaceRows, type ErasureTarget, type Transaction } from "../platform/public.js";

/** Children first. Members come after all that names them, and roles after the members who hold them. */
const tables = [reassignmentJobs, recordShares, teamMembers, teams, departments, invitations, memberships, customRoleGrants, customRoles];

/** Tenancy's part of an erasure: which workspaces are due, and at the very end the members and the workspace itself. */
@Injectable()
export class ErasureParticipants implements OnModuleInit, ErasureTarget {
  constructor(@Inject(Participants) private readonly participants: Participants) {}

  onModuleInit() {
    this.participants.register(ErasureTargets, { name: "tenancy.workspace", impl: this });
    this.participants.register(ErasurePurgers, { name: auditErasure.name, impl: auditErasure });
    this.participants.register(ErasurePurgers, {
      name: "tenancy.workspace",
      impl: { name: "tenancy.workspace", last: true, purge: (tx, workspaceId, limit) => this.purge(tx, workspaceId, limit) },
    });
  }

  async due(tx: Transaction) {
    const rows = await tx
      .select({ id: workspaces.id })
      .from(workspaces)
      .where(and(eq(workspaces.status, "ERASURE_REQUESTED"), sql`${workspaces.erasureDueAt} <= now()`));
    return rows.map((row) => row.id);
  }

  async lock(tx: Transaction, workspaceId: string) {
    const [row] = await tx
      .select({ status: workspaces.status, registeredAt: workspaces.createdAt, requestedAt: workspaces.erasureRequestedAt, due: sql<boolean>`${workspaces.erasureDueAt} <= now()` })
      .from(workspaces)
      .where(eq(workspaces.id, workspaceId))
      .for("update");
    return row?.status === "ERASURE_REQUESTED" && row.due && row.requestedAt ? { registeredAt: row.registeredAt, requestedAt: row.requestedAt } : undefined;
  }

  async begin(tx: Transaction, workspaceId: string) {
    await tx.update(workspaces).set({ erasureStartedAt: sql`now()` }).where(eq(workspaces.id, workspaceId));
    const [requester] = await tx
      .select({ userId: memberships.userId })
      .from(memberships)
      .innerJoin(workspaces, and(eq(workspaces.id, memberships.workspaceId), eq(workspaces.erasureRequestedBy, memberships.id)))
      .where(eq(memberships.workspaceId, workspaceId));
    return requester?.userId ?? null;
  }

  async beginAgain(tx: Transaction, workspaceId: string) {
    const [row] = await tx
      .update(workspaces)
      .set({
        status: "ERASURE_REQUESTED",
        erasureRequestedAt: sql`coalesce(${workspaces.erasureRequestedAt}, now())`,
        erasureDueAt: sql`coalesce(${workspaces.erasureDueAt}, now())`,
        erasureStartedAt: sql`now()`,
      })
      .where(eq(workspaces.id, workspaceId))
      .returning({ registeredAt: workspaces.createdAt });
    return row?.registeredAt ?? null;
  }

  async exists(tx: Transaction, workspaceId: string) {
    return (await tx.select({ id: workspaces.id }).from(workspaces).where(eq(workspaces.id, workspaceId))).length > 0;
  }

  completed(tx: Transaction, requestedByUserId: string) {
    return requestWorkspaceErasedMail(tx, requestedByUserId).then(() => {});
  }

  private async purge(tx: Transaction, workspaceId: string, limit: number) {
    const removed = await deleteWorkspaceRows(tx, tables, workspaceId, limit);
    if (removed > 0) return removed;
    return (await tx.delete(workspaces).where(eq(workspaces.id, workspaceId))).rowCount ?? 0;
  }
}
