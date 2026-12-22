import { Inject, Injectable } from "@nestjs/common";
import type { ListAuditQuery } from "@folio/contracts/tenancy";
import { workspaceMemberships as memberships } from "@folio/database/schema/tenancy";
import { and, eq, inArray } from "drizzle-orm";
import { IdentityDirectory } from "../auth/public.js";
import { listEntries } from "../audit/public.js";
import { Database } from "../platform/public.js";
import { decodeCursor, encodeCursor } from "./cursor.js";
import { workspaceSettings } from "./directory.js";
import type { ActorContext } from "./pipeline.js";

const DEFAULT_PAGE = 25;

/** The audit log as an Owner or Admin reads it: Audit's entries with the names of the members who acted. */
@Injectable()
export class AuditLog {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(IdentityDirectory) private readonly identity: IdentityDirectory,
  ) {}

  async list(actor: ActorContext, query: ListAuditQuery) {
    const { cursor, limit = DEFAULT_PAGE, ...filter } = query;
    const fingerprint = [filter.entityType, filter.entityId, filter.actorMembershipId, filter.from, filter.to].map((part) => part ?? "").join("|");
    const position = cursor ? decodeCursor(cursor, actor.workspaceId, fingerprint) : undefined;
    const { rows, next, members } = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const { timezone } = await workspaceSettings(tx, actor.workspaceId);
      const page = await listEntries(tx, actor.workspaceId, { ...filter, timezone }, limit, position);
      const ids = [...new Set(page.rows.flatMap((row) => row.actorMembershipId ?? []))];
      const found = ids.length
        ? await tx
            .select({ id: memberships.id, userId: memberships.userId, status: memberships.status })
            .from(memberships)
            .where(and(eq(memberships.workspaceId, actor.workspaceId), inArray(memberships.id, ids)))
        : [];
      return { ...page, members: new Map(found.map((member) => [member.id, member])) };
    });
    const people = await this.identity.describeUsers([...members.values()].map((member) => member.userId));
    return {
      data: rows.map((row) => {
        const member = row.actorMembershipId ? members.get(row.actorMembershipId) : undefined;
        return {
          id: row.id,
          occurredAt: row.occurredAt.toISOString(),
          actor: {
            type: row.actorType,
            membershipId: row.actorMembershipId,
            name: member ? (people.get(member.userId)?.name ?? "Unknown member") : row.actorLabel,
            deactivated: member?.status === "DEACTIVATED",
            runId: row.actorRunId,
          },
          action: row.action,
          entity: { type: row.entityType, id: row.entityId },
          changes: row.changes,
          requestId: row.requestId,
        };
      }),
      nextCursor: next ? encodeCursor(actor.workspaceId, fingerprint, next) : null,
    };
  }
}
