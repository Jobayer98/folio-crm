import { Inject, Injectable } from "@nestjs/common";
import type { WorkspaceRole } from "@folio/contracts/tenancy";
import { workspaceMemberships as memberships, workspaces, type SuspensionCategory } from "@folio/database/schema/tenancy";
import { and, asc, eq, sql } from "drizzle-orm";
import { append } from "../audit/public.js";
import { IdentityDirectory } from "../auth/public.js";
import { Database, PlatformSettings, apiError, notFound, outbox, type Transaction } from "../platform/public.js";
import { workspaceReactivatedEvent, workspaceSuspendedEvent } from "./events.js";
import type { ActorContext } from "./pipeline.js";
import type { WorkspaceSuspensionResponse } from "./types.js";

export interface SuspensionChange {
  workspaceId: string;
  /** The version the administrator saw; another one is refused with 409. */
  version: number;
}

/** The workspace, locked until the unit of work ends, as the administrator last saw it. */
async function locked(tx: Transaction, { workspaceId, version }: SuspensionChange) {
  const [row] = await tx
    .select({ name: workspaces.name, version: workspaces.version, suspendedAt: workspaces.suspendedAt, category: workspaces.suspensionCategory })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId))
    .for("update");
  if (!row) throw notFound();
  if (row.version !== version) throw apiError(409, "VERSION_CONFLICT", "This business changed since you loaded it. Reload and try again.");
  return row;
}

/**
 * Closes a workspace to everyone in it (BR-OPS-014): from the next request on nobody works in it, and what runs in the
 * background waits. Sessions, data and subscription stay as they are. Runs in the caller's unit of work, which carries
 * the workspace's context; the caller has checked that the administrator may do this and logs it there.
 */
export async function suspendWorkspace(tx: Transaction, change: SuspensionChange & { category: SuspensionCategory; note: string; confirmName: string; administratorId: string }) {
  const { workspaceId, category, note, confirmName, administratorId } = change;
  const row = await locked(tx, change);
  if (row.suspendedAt) throw apiError(409, "ALREADY_SUSPENDED", "This business is already suspended.");
  if (confirmName !== row.name) throw apiError(400, "CONFIRMATION_MISMATCH", "The name is not the name of this business.");
  await tx
    .update(workspaces)
    .set({
      suspendedAt: sql`statement_timestamp()`,
      suspensionCategory: category,
      suspensionNote: note,
      suspendedBy: administratorId,
      version: sql`${workspaces.version} + 1`,
      updatedAt: sql`statement_timestamp()`,
    })
    .where(eq(workspaces.id, workspaceId));
  // The members' own log says that it happened. Why stays with the platform.
  await append(tx, { type: "SYSTEM", workspaceId }, { action: "workspace.suspended", entityType: "workspace", entityId: workspaceId, changes: {} });
  await outbox.add(tx, { ...workspaceSuspendedEvent, payload: { workspaceId }, actorMembershipId: null });
  return { name: row.name };
}

/** Opens a suspended workspace again (BR-OPS-015). What waits goes on; what was due meanwhile is not sent late. */
export async function reactivateWorkspace(tx: Transaction, change: SuspensionChange) {
  const { workspaceId } = change;
  const row = await locked(tx, change);
  if (!row.suspendedAt) throw apiError(409, "NOT_SUSPENDED", "This business is not suspended.");
  await tx
    .update(workspaces)
    .set({
      suspendedAt: null,
      suspensionCategory: null,
      suspensionNote: null,
      suspendedBy: null,
      reactivatedAt: sql`statement_timestamp()`,
      version: sql`${workspaces.version} + 1`,
      updatedAt: sql`statement_timestamp()`,
    })
    .where(eq(workspaces.id, workspaceId));
  await append(tx, { type: "SYSTEM", workspaceId }, { action: "workspace.reactivated", entityType: "workspace", entityId: workspaceId, changes: {} });
  await outbox.add(tx, { ...workspaceReactivatedEvent, payload: { workspaceId }, actorMembershipId: null });
  return { name: row.name, category: row.category };
}

/** What a member of a suspended workspace is told: since when, and who can help. Never the category or the note. */
@Injectable()
export class Suspensions {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(IdentityDirectory) private readonly identity: IdentityDirectory,
    @Inject(PlatformSettings) private readonly settings: PlatformSettings,
  ) {}

  /** 404 while the workspace is open. */
  async get(actor: ActorContext): Promise<WorkspaceSuspensionResponse> {
    const { workspaceId } = actor;
    return this.database.run({ workspaceId }, async (tx) => {
      const [row] = await tx.select({ name: workspaces.name, suspendedAt: workspaces.suspendedAt }).from(workspaces).where(eq(workspaces.id, workspaceId));
      if (!row?.suspendedAt) throw notFound();
      const owners = await tx
        .select({ userId: memberships.userId })
        .from(memberships)
        .where(and(eq(memberships.workspaceId, workspaceId), eq(memberships.role, "OWNER"), eq(memberships.status, "ACTIVE")))
        .orderBy(asc(memberships.createdAt), asc(memberships.id));
      const people = await this.identity.describeUsers(owners.map((owner) => owner.userId), tx);
      return {
        data: {
          name: row.name,
          suspendedAt: row.suspendedAt.toISOString(),
          role: actor.role as WorkspaceRole,
          owners: owners.flatMap(({ userId }) => people.get(userId)?.name ?? []),
          supportEmail: (await this.settings.read("general", tx)).supportEmail,
        },
      };
    });
  }
}
