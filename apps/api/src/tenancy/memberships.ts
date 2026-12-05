import { Inject, Injectable } from "@nestjs/common";
import type { ListMembershipsQuery, MembershipStatus, UpdateMembershipInput, WorkspaceRole } from "@folio/contracts/tenancy";
import { workspaceMemberships as memberships, workspaces } from "@folio/database/schema/tenancy";
import { and, asc, eq, sql } from "drizzle-orm";
import { append } from "../audit/public.js";
import { IdentityDirectory } from "../auth/public.js";
import { Database, apiError, notFound } from "../platform/public.js";
import { can } from "./permissions.js";
import { reconfirmActor, type ActorContext } from "./pipeline.js";

const DEFAULT_PAGE = 25;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const forbidden = () => apiError(403, "FORBIDDEN", "You do not have permission to change this member.");

interface MembershipRow {
  id: string;
  userId: string;
  role: WorkspaceRole;
  status: MembershipStatus;
  version: number;
  createdAt: Date;
}
const columns = {
  id: memberships.id,
  userId: memberships.userId,
  role: memberships.role,
  status: memberships.status,
  version: memberships.version,
  createdAt: memberships.createdAt,
};

const microseconds = sql<string>`to_char(${memberships.createdAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

interface Cursor {
  w: string;
  s: string;
  t: string;
  i: string;
}
function encodeCursor(cursor: Cursor) {
  return Buffer.from(JSON.stringify(cursor)).toString("base64url");
}
/** Cursors are bound to the workspace and status filter (same rule as BR-ANL-005). */
/** True for a calendar-valid UTC instant: rejects 2026-13-45 or 2026-02-30 that the pattern alone accepts. */
function realInstant(value: string) {
  const millis = Date.parse(`${value.slice(0, 23)}Z`);
  return !Number.isNaN(millis) && new Date(millis).toISOString().slice(0, 23) === value.slice(0, 23);
}
function decodeCursor(value: string, workspaceId: string, status: string): { at: string; id: string } {
  const invalid = () => apiError(400, "INVALID_INPUT", "Invalid cursor.", { cursor: "Start again from the first page." });
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
  } catch {
    throw invalid();
  }
  // Anything but exactly our cursor shape is a 400, never a TypeError or a PostgreSQL cast error (review CR-1).
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw invalid();
  const cursor = parsed as Partial<Cursor>;
  const at = cursor.t;
  if (
    cursor.w !== workspaceId ||
    cursor.s !== status ||
    typeof at !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(at) ||
    !realInstant(at) ||
    typeof cursor.i !== "string" ||
    !uuid.test(cursor.i)
  ) {
    throw invalid();
  }
  return { at, id: cursor.i };
}

@Injectable()
export class Memberships {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(IdentityDirectory) private readonly identity: IdentityDirectory,
  ) {}

  /** REQ-TEN-011: everyone sees names, roles and statuses; only Owner and Admin see emails (TM-20). */
  async list(actor: ActorContext, query: ListMembershipsQuery) {
    const limit = query.limit ?? DEFAULT_PAGE;
    const status = query.status ?? "";
    const after = query.cursor ? decodeCursor(query.cursor, actor.workspaceId, status) : undefined;
    const rows = await this.database.run({ workspaceId: actor.workspaceId }, (tx) =>
      tx
        .select({ ...columns, position: microseconds })
        .from(memberships)
        .where(
          and(
            eq(memberships.workspaceId, actor.workspaceId),
            query.status ? eq(memberships.status, query.status) : undefined,
            // Keyset on (created_at, id) at the database's microsecond precision; Date would drop microseconds.
            after ? sql`(${memberships.createdAt}, ${memberships.id}) > (${after.at}::timestamptz, ${after.id}::uuid)` : undefined,
          ),
        )
        .orderBy(asc(memberships.createdAt), asc(memberships.id))
        .limit(limit + 1),
    );
    const page = rows.slice(0, limit) as Array<MembershipRow & { position: string }>;
    const people = await this.identity.describeUsers(page.map((row) => row.userId));
    const withEmail = can(actor.role, "members.email.read");
    const last = page.at(-1);
    return {
      data: page.map((row) => this.view(row, people.get(row.userId), withEmail)),
      nextCursor:
        rows.length > limit && last
          ? encodeCursor({ w: actor.workspaceId, s: status, t: last.position, i: last.id })
          : null,
    };
  }

  /**
   * REQ-TEN-008 and REQ-TEN-009 under BR-TEN-001 and BR-TEN-004. Locks the workspace row, then the Owner memberships
   * in ID order, then the target (Tenancy §F concurrency), so concurrent demotions of the last Owners serialize and
   * one of them fails with LAST_OWNER (AC-TEN-029). Audited in the same transaction (REQ-TEN-014).
   */
  async update(actor: ActorContext, membershipId: string, input: UpdateMembershipInput) {
    const result = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      await tx.select({ id: workspaces.id }).from(workspaces).where(eq(workspaces.id, actor.workspaceId)).for("update");
      const owners = await tx
        .select({ id: memberships.id })
        .from(memberships)
        .where(
          and(
            eq(memberships.workspaceId, actor.workspaceId),
            eq(memberships.role, "OWNER"),
            eq(memberships.status, "ACTIVE"),
          ),
        )
        .orderBy(asc(memberships.id))
        .for("update");
      const [target] = (await tx
        .select(columns)
        .from(memberships)
        .where(and(eq(memberships.workspaceId, actor.workspaceId), eq(memberships.id, membershipId)))
        .for("update")) as MembershipRow[];
      if (!target) throw notFound();
      // BR-TEN-001 first: whoever tries to remove the last Active Owner gets LAST_OWNER (AC-TEN-028), including the
      // loser of two concurrent demotions, whose own role the winner may just have changed (AC-TEN-029).
      const losesOwner =
        target.status === "ACTIVE" &&
        target.role === "OWNER" &&
        (input.status === "DEACTIVATED" || (input.role !== undefined && input.role !== "OWNER"));
      if (losesOwner && owners.length <= 1) {
        throw apiError(409, "LAST_OWNER", "A workspace needs at least one active Owner. Promote someone else first.");
      }
      // The caller's own membership may have changed since the pipeline ran; re-read it under the same locks.
      const caller = (await reconfirmActor(tx, actor)).role;
      this.authorize(caller, target, input);
      if (target.version !== input.expectedVersion) {
        throw apiError(409, "VERSION_CONFLICT", "This member changed since you loaded it. Reload and try again.");
      }
      if (target.status === "DEACTIVATED") {
        throw apiError(409, "MEMBERSHIP_DEACTIVATED", "This member is deactivated. Invite them again to restore access.");
      }
      if (input.role !== undefined && input.role === target.role) return { row: target, caller };
      const [row] = (await tx
        .update(memberships)
        .set(
          input.status === "DEACTIVATED"
            ? { status: "DEACTIVATED", deactivatedAt: sql`statement_timestamp()`, version: target.version + 1 }
            : { role: input.role, version: target.version + 1 },
        )
        .where(eq(memberships.id, target.id))
        .returning(columns)) as MembershipRow[];
      if (!row) throw notFound();
      // M03-C04 clears team-manager flags here when a Manager changes role (BR-TEN-017, AC-TEN-030).
      await append(
        tx,
        { type: "MEMBER", workspaceId: actor.workspaceId, membershipId: actor.membershipId },
        input.status === "DEACTIVATED"
          ? {
              action: "membership.deactivated",
              entityType: "membership",
              entityId: target.id,
              changes: { status: { old: target.status, new: "DEACTIVATED" } },
            }
          : {
              action: "membership.role-changed",
              entityType: "membership",
              entityId: target.id,
              changes: { role: { old: target.role, new: row.role } },
            },
      );
      return { row, caller };
    });
    const people = await this.identity.describeUsers([result.row.userId]);
    return { data: this.view(result.row, people.get(result.row.userId), can(result.caller, "members.email.read")) };
  }

  /** BR-TEN-004 and the Admin-on-Admin rule (Tenancy §I note, D30). */
  private authorize(role: WorkspaceRole, target: MembershipRow, input: UpdateMembershipInput) {
    if (input.status === "DEACTIVATED") {
      if (!can(role, "members.deactivate")) throw forbidden();
      if (role !== "OWNER" && (target.role === "OWNER" || target.role === "ADMIN")) throw forbidden();
      return;
    }
    if (!can(role, "members.role.update")) throw forbidden();
    if (role === "OWNER") return;
    const movable: WorkspaceRole[] = ["MANAGER", "REP"];
    if (!movable.includes(target.role) || !input.role || !movable.includes(input.role)) throw forbidden();
  }

  private view(row: MembershipRow, person: { name: string; email: string } | undefined, withEmail: boolean) {
    return {
      membershipId: row.id,
      userId: row.userId,
      name: person?.name ?? "Unknown member",
      ...(withEmail && person ? { email: person.email } : {}),
      role: row.role,
      status: row.status,
      version: row.version,
      joinedAt: row.createdAt.toISOString(),
    };
  }
}
