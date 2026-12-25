import { createHash } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import type { CreateInvitationInput, InvitationRole, ListInvitationsQuery } from "@folio/contracts/tenancy";
import {
  invitations,
  workspaceMemberships as memberships,
  teamMembers,
  workspaces,
} from "@folio/database/schema/tenancy";
import { and, asc, eq, sql } from "drizzle-orm";
import type { Response } from "express";
import { append } from "../audit/public.js";
import { IdentityDirectory, InvitedAccounts } from "../auth/public.js";
import { Database, Entitlements, RateLimiter, apiError, notFound, type Transaction } from "../platform/public.js";
import { after, decodeCursor, encodeCursor, microseconds } from "./cursor.js";
import { activeMemberCount } from "./directory.js";
import { requestInvitationMail } from "./invitation-mail.js";
import { can } from "./permissions.js";
import { reconfirmActor, type ActorContext } from "./pipeline.js";

const DEFAULT_PAGE = 25;
/** Invitation lifetime (BR-TEN-013). */
const LIFETIME = sql`statement_timestamp() + interval '7 days'`;
/** Initial limits (BR-TEN-024), to be tuned from observed traffic. */
const ISSUE_LIMIT = { max: 50, windowSeconds: 3600 };
const LOOKUP_LIMIT = { max: 20, windowSeconds: 900 };
/** Without a session: per link, and per client address (which many people can share behind one proxy). */
const ADDRESS_LIMIT = { max: 100, windowSeconds: 900 };

const digest = (token: string) => createHash("sha256").update(token).digest("hex");
const forbidden = () => apiError(403, "FORBIDDEN", "You do not have permission to do this.");
const invalidLink = () =>
  apiError(400, "INVITATION_INVALID", "This invitation is no longer valid. Ask for a new one.");
const notPending = () => apiError(409, "INVITATION_NOT_PENDING", "This invitation was already accepted or revoked.");

/** `s***@example.test`: enough for the invitee to recognize the address, not enough to learn it. */
export function maskEmail(email: string) {
  const at = email.lastIndexOf("@");
  return `${Array.from(email.slice(0, at))[0] ?? ""}***${email.slice(at)}`;
}

export interface InvitationView {
  invitationId: string;
  email: string;
  role: InvitationRole;
  invitedByMembershipId: string;
  invitedByName: string;
  createdAt: string;
  expiresAt: string;
  expired: boolean;
}

interface InvitationRow {
  id: string;
  email: string;
  role: InvitationRole;
  status: "PENDING" | "ACCEPTED" | "REVOKED";
  invitedBy: string;
  createdAt: Date;
  expiresAt: Date;
  expired: boolean;
}
const columns = {
  id: invitations.id,
  email: invitations.email,
  role: invitations.role,
  status: invitations.status,
  invitedBy: invitations.invitedBy,
  createdAt: invitations.createdAt,
  expiresAt: invitations.expiresAt,
  expired: sql<boolean>`${invitations.expiresAt} <= statement_timestamp()`,
};

const member = (caller: ActorContext) =>
  ({ type: "MEMBER", workspaceId: caller.workspaceId, membershipId: caller.membershipId }) as const;

/** Re-reads the caller under the command's transaction: a demoted or deactivated caller is refused. */
async function inviter(tx: Transaction, actor: ActorContext) {
  const caller = await reconfirmActor(tx, actor);
  if (!can(caller, "invitations.manage")) throw forbidden();
  return caller;
}

/**
 * Invitations. Issue, resend and revoke run in the workspace's unit of work with their audit entry. The link secret is
 * minted only by `deliver`, after commit, and only its SHA-256 hash is stored: it never reaches the audit log, the
 * response, a queue or a log line. Preview and accept find the invitation through the hash-keyed lookup policy, then
 * act under that invitation's workspace context.
 */
@Injectable()
export class Invitations {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(IdentityDirectory) private readonly identity: IdentityDirectory,
    @Inject(InvitedAccounts) private readonly accounts: InvitedAccounts,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
    @Inject(Entitlements) private readonly entitlements: Entitlements,
  ) {}

  /** Pending invitations, including expired ones that can still be resent. */
  async list(actor: ActorContext, query: ListInvitationsQuery) {
    const limit = query.limit ?? DEFAULT_PAGE;
    const position = query.cursor ? decodeCursor(query.cursor, actor.workspaceId, "PENDING") : undefined;
    const rows = await this.database.run({ workspaceId: actor.workspaceId }, (tx) =>
      tx
        .select({ ...columns, position: microseconds(invitations.createdAt), inviterUserId: memberships.userId })
        .from(invitations)
        .innerJoin(
          memberships,
          and(eq(memberships.workspaceId, invitations.workspaceId), eq(memberships.id, invitations.invitedBy)),
        )
        .where(
          and(
            eq(invitations.workspaceId, actor.workspaceId),
            eq(invitations.status, "PENDING"),
            position ? after(invitations.createdAt, invitations.id, position) : undefined,
          ),
        )
        .orderBy(asc(invitations.createdAt), asc(invitations.id))
        .limit(limit + 1),
    );
    const page = rows.slice(0, limit) as Array<InvitationRow & { position: string; inviterUserId: string }>;
    const people = await this.identity.describeUsers(page.map((row) => row.inviterUserId));
    const last = page.at(-1);
    return {
      data: page.map((row) => view(row, people.get(row.inviterUserId)?.name)),
      nextCursor:
        rows.length > limit && last ? encodeCursor(actor.workspaceId, "PENDING", { at: last.position, id: last.id }) : null,
    };
  }

  /**
   * One Pending invitation per address, replaced in place by a new one (new role and expiry, earlier link void);
   * BR-TEN-012 to BR-TEN-015. Rate limits (BR-TEN-024) count every attempt and fail closed.
   */
  async create(actor: ActorContext, res: Response, input: CreateInvitationInput) {
    await this.limitIssue(actor, res);
    // Identity's global table, read before the unit of work; the membership check below runs under its locks.
    const existingUser = await this.identity.findUserByEmail(input.email);
    const result = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await inviter(tx, actor);
      if (input.role === "ADMIN" && caller.role !== "OWNER") throw forbidden();
      if (existingUser) {
        const [active] = await tx
          .select({ id: memberships.id })
          .from(memberships)
          .where(
            and(
              eq(memberships.workspaceId, actor.workspaceId),
              eq(memberships.userId, existingUser),
              eq(memberships.status, "ACTIVE"),
            ),
          );
        if (active) throw apiError(409, "ALREADY_MEMBER", "This person is already a member of the workspace.");
      }
      await this.freeSeat(tx, actor.workspaceId);
      // Atomic under concurrent invites of the same address: the partial unique index arbitrates (BR-TEN-013).
      const [row] = (await tx
        .insert(invitations)
        .values({
          workspaceId: actor.workspaceId,
          email: input.email,
          role: input.role,
          invitedBy: caller.membershipId,
          expiresAt: LIFETIME,
        })
        .onConflictDoUpdate({
          target: [invitations.workspaceId, invitations.email],
          targetWhere: sql`status = 'PENDING'`,
          set: { role: input.role, invitedBy: caller.membershipId, expiresAt: LIFETIME, tokenHash: null },
        })
        .returning({ ...columns, inserted: sql<boolean>`xmax = 0` })) as Array<InvitationRow & { inserted: boolean }>;
      if (!row) throw new Error("Invitation upsert returned no row.");
      await append(tx, member(caller), {
        action: "invitation.issued",
        entityType: "invitation",
        entityId: row.id,
        changes: { email: row.email, role: row.role, replaced: !row.inserted },
      });
      await requestInvitationMail(tx, row.id, caller.membershipId);
      return { row, caller };
    });
    const people = await this.identity.describeUsers([result.caller.userId]);
    return { data: view(result.row, people.get(result.caller.userId)?.name) };
  }

  /** Restart the expiry and send a new link; the earlier one is void at once (BR-TEN-013). */
  async resend(actor: ActorContext, res: Response, invitationId: string) {
    await this.limitIssue(actor, res);
    const row = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await inviter(tx, actor);
      const current = await this.lock(tx, actor.workspaceId, invitationId);
      if (current.status !== "PENDING") throw notPending();
      // Resending an Admin invitation is inviting as Admin, which only the Owner role may do (BR-TEN-014).
      if (current.role === "ADMIN" && caller.role !== "OWNER") throw forbidden();
      const [updated] = (await tx
        .update(invitations)
        .set({ expiresAt: LIFETIME, tokenHash: null })
        .where(eq(invitations.id, current.id))
        .returning(columns)) as InvitationRow[];
      if (!updated) throw notFound();
      await append(tx, member(caller), {
        action: "invitation.resent",
        entityType: "invitation",
        entityId: current.id,
        changes: { expiresAt: { old: current.expiresAt.toISOString(), new: updated.expiresAt.toISOString() } },
      });
      await requestInvitationMail(tx, current.id, caller.membershipId);
      const [inviterRow] = await tx
        .select({ userId: memberships.userId })
        .from(memberships)
        .where(and(eq(memberships.workspaceId, actor.workspaceId), eq(memberships.id, updated.invitedBy)));
      return { ...updated, inviterUserId: inviterRow?.userId };
    });
    const people = await this.identity.describeUsers(row.inviterUserId ? [row.inviterUserId] : []);
    return { data: view(row, row.inviterUserId ? people.get(row.inviterUserId)?.name : undefined) };
  }

  /** Pending becomes Revoked; the link stops working. */
  async revoke(actor: ActorContext, invitationId: string) {
    await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await inviter(tx, actor);
      const current = await this.lock(tx, actor.workspaceId, invitationId);
      if (current.status !== "PENDING") throw notPending();
      await tx.update(invitations).set({ status: "REVOKED" }).where(eq(invitations.id, current.id));
      await append(tx, member(caller), {
        action: "invitation.revoked",
        entityType: "invitation",
        entityId: current.id,
        changes: { status: { old: "PENDING", new: "REVOKED" } },
      });
    });
  }

  /**
   * Which workspace is inviting, and for which address. Anyone holding the link's secret may ask (it was sent to that
   * address); a signed-in caller with another address is told so instead.
   */
  async preview(res: Response, caller: { userId: string | null; address: string }, token: string) {
    const hash = digest(token);
    if (caller.userId) await this.limitLookup(caller.userId, res);
    else await this.limitAnonymous(caller.address, hash, res);
    const workspaceId = await this.find(hash);
    const email = caller.userId ? await this.callerEmail(caller.userId) : null;
    const found = await this.database.run({ workspaceId }, async (tx) => {
      const row = await this.usable(tx, workspaceId, hash, false);
      if (email !== null && row.email !== email) throw mismatch(row.email);
      const [workspace] = await tx.select({ name: workspaces.name }).from(workspaces).where(eq(workspaces.id, workspaceId));
      const [inviterRow] = await tx
        .select({ userId: memberships.userId })
        .from(memberships)
        .where(and(eq(memberships.workspaceId, workspaceId), eq(memberships.id, row.invitedBy)));
      return { email: row.email, role: row.role, workspaceName: workspace?.name ?? "", inviterUserId: inviterRow?.userId };
    });
    const accountId = await this.identity.findUserByEmail(found.email);
    const people = await this.identity.describeUsers(found.inviterUserId ? [found.inviterUserId] : []);
    return {
      data: {
        workspaceName: found.workspaceName,
        role: found.role,
        invitedByName: (found.inviterUserId && people.get(found.inviterUserId)?.name) || "A workspace admin",
        email: found.email,
        hasAccount: accountId !== undefined && (await this.accounts.isVerified(accountId)),
      },
    };
  }

  /**
   * BR-TEN-003, BR-TEN-016: one transaction locks the invitation, creates the membership or reactivates the Deactivated
   * one with the invited role (same ID, so owned records stay), consumes the invitation and audits it. A concurrent
   * second accept waits on the lock, then finds it Accepted: 400.
   */
  async accept(res: Response, userId: string, token: string) {
    await this.limitLookup(userId, res);
    const hash = digest(token);
    const workspaceId = await this.find(hash);
    const email = await this.callerEmail(userId);
    const membershipId = await this.database.run({ workspaceId }, async (tx) => {
      const row = await this.usable(tx, workspaceId, hash, true);
      if (row.email !== email) throw mismatch(row.email);
      return this.enrol(tx, workspaceId, row, userId);
    });
    return { data: { workspaceId, membershipId } };
  }

  /**
   * Accept without a session, for an address with no verified account: one transaction creates the account and the
   * membership, so a link that stops being usable leaves neither behind. The caller signs in afterwards.
   */
  async join(res: Response, address: string, input: { token: string; name: string; password: string }) {
    const hash = digest(input.token);
    await this.limitAnonymous(address, hash, res);
    const workspaceId = await this.find(hash);
    const passwordHash = await this.accounts.hash(input.password);
    const membershipId = await this.database.run({ workspaceId }, async (tx) => {
      const row = await this.usable(tx, workspaceId, hash, true);
      const userId = await this.accounts.claim(tx, row.email, input.name, passwordHash);
      return this.enrol(tx, workspaceId, row, userId);
    });
    return { data: { workspaceId, membershipId } };
  }

  /** The membership, the consumed invitation and the audit entry, in the transaction that holds the invitation. */
  private async enrol(tx: Transaction, workspaceId: string, row: InvitationRow, userId: string): Promise<string> {
    await this.entitlements.assertUnlocked(workspaceId);
    const [existing] = await tx
      .select({ id: memberships.id, status: memberships.status, version: memberships.version })
      .from(memberships)
      .where(and(eq(memberships.workspaceId, workspaceId), eq(memberships.userId, userId)))
      .for("update");
    // An Active member cannot hold a usable invitation (BR-TEN-015 at issue time); refuse rather than change roles.
    if (existing?.status === "ACTIVE") throw invalidLink();
    await this.freeSeat(tx, workspaceId);
    let id: string;
    let cleared: string[] = [];
    if (existing) {
      await tx
        .update(memberships)
        // Invitations carry built-in roles only (BR-TEN-035), so a returning holder of a custom role gives it up.
        .set({ status: "ACTIVE", deactivatedAt: null, role: row.role, customRoleId: null, version: existing.version + 1 })
        .where(eq(memberships.id, existing.id));
      id = existing.id;
      // BR-TEN-017: team-manager flags kept through deactivation (BR-TEN-018) survive only for a Manager.
      if (row.role !== "MANAGER") {
        const rows = await tx
          .update(teamMembers)
          .set({ isManager: false })
          .where(and(eq(teamMembers.workspaceId, workspaceId), eq(teamMembers.membershipId, id), eq(teamMembers.isManager, true)))
          .returning({ teamId: teamMembers.teamId });
        cleared = rows.map((entry) => entry.teamId).sort();
      }
    } else {
      const [created] = await tx
        .insert(memberships)
        .values({ workspaceId, userId, role: row.role })
        .returning({ id: memberships.id });
      if (!created) throw new Error("Membership insert returned no row.");
      id = created.id;
    }
    await tx
      .update(invitations)
      .set({ status: "ACCEPTED", acceptedMembershipId: id })
      .where(eq(invitations.id, row.id));
    await append(
      tx,
      { type: "MEMBER", workspaceId, membershipId: id },
      {
        action: "invitation.accepted",
        entityType: "invitation",
        entityId: row.id,
        changes: {
          status: { old: "PENDING", new: "ACCEPTED" },
          membershipId: id,
          role: row.role,
          reactivated: Boolean(existing),
          ...(cleared.length ? { managerFlagsCleared: cleared } : {}),
        },
      },
    );
    return id;
  }

  /** BR-BIL-005: 402 when every seat is taken. A seat is an active membership; an open invitation takes none. */
  private async freeSeat(tx: Transaction, workspaceId: string) {
    await this.entitlements.check(tx, workspaceId, "seats", () => activeMemberCount(tx, workspaceId));
  }

  private async limitIssue(actor: ActorContext, res: Response) {
    // BR-TEN-024: per workspace and per inviting user across workspaces; both fail closed.
    await this.limiter.limit(res, { name: "invite-workspace", key: `tenancy:invite:workspace:${actor.workspaceId}`, ...ISSUE_LIMIT, failClosed: true });
    await this.limiter.limit(res, { name: "invite-user", key: `tenancy:invite:user:${actor.userId}`, ...ISSUE_LIMIT, failClosed: true });
  }

  private async limitLookup(userId: string, res: Response) {
    await this.limiter.limit(res, { name: "invitation-lookup", key: `tenancy:invitation-lookup:${userId}`, ...LOOKUP_LIMIT, failClosed: true });
  }

  private async limitAnonymous(address: string, hash: string, res: Response) {
    await this.limiter.limit(res, { name: "invitation-address", key: `tenancy:invitation-address:${address}`, ...ADDRESS_LIMIT, failClosed: true });
    await this.limiter.limit(res, { name: "invitation-link", key: `tenancy:invitation-link:${hash}`, ...LOOKUP_LIMIT, failClosed: true });
  }

  /** Bootstrap lookup: the only row visible under this hash, or the generic invalid-link error. */
  private async find(hash: string): Promise<string> {
    const [row] = await this.database.run({ invitationTokenHash: hash }, (tx) =>
      tx.select({ workspaceId: invitations.workspaceId }).from(invitations).where(eq(invitations.tokenHash, hash)),
    );
    if (!row) throw invalidLink();
    return row.workspaceId;
  }

  /** Pending, unexpired, in a workspace that is open, and still carrying this hash; otherwise the generic 400. */
  private async usable(tx: Transaction, workspaceId: string, hash: string, forUpdate: boolean) {
    const query = tx
      .select({ ...columns, workspaceStatus: workspaces.status, suspendedAt: workspaces.suspendedAt })
      .from(invitations)
      .innerJoin(workspaces, eq(workspaces.id, invitations.workspaceId))
      .where(and(eq(invitations.workspaceId, workspaceId), eq(invitations.tokenHash, hash)));
    const [row] = (await (forUpdate ? query.for("update", { of: invitations }) : query)) as Array<
      InvitationRow & { workspaceStatus: string; suspendedAt: Date | null }
    >;
    if (row?.status !== "PENDING" || row.expired || row.workspaceStatus !== "ACTIVE" || row.suspendedAt) throw invalidLink();
    return row;
  }

  private async lock(tx: Transaction, workspaceId: string, invitationId: string): Promise<InvitationRow> {
    const [row] = (await tx
      .select(columns)
      .from(invitations)
      .where(and(eq(invitations.workspaceId, workspaceId), eq(invitations.id, invitationId)))
      .for("update")) as InvitationRow[];
    if (!row) throw notFound();
    return row;
  }

  /** The signed-in user's normalized email. Sessions exist only for verified accounts, so it is verified. */
  private async callerEmail(userId: string) {
    const person = (await this.identity.describeUsers([userId])).get(userId);
    if (!person) throw apiError(401, "UNAUTHORIZED", "Sign in to continue.");
    return person.email;
  }
}

function mismatch(invited: string) {
  return apiError(
    403,
    "INVITATION_EMAIL_MISMATCH",
    "This invitation is for another email address. Sign in with that address.",
    { email: maskEmail(invited) },
  );
}

function view(row: InvitationRow, inviterName: string | undefined): InvitationView {
  return {
    invitationId: row.id,
    email: row.email,
    role: row.role,
    invitedByMembershipId: row.invitedBy,
    invitedByName: inviterName ?? "Unknown member",
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    expired: row.expired,
  };
}
