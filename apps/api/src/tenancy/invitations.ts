import { createHash, randomBytes } from "node:crypto";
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
import { IdentityDirectory, webOrigin } from "../auth/public.js";
import { Database, MailSender, RateLimiter, apiError, notFound, type Transaction } from "../platform/public.js";
import { after, decodeCursor, encodeCursor, microseconds } from "./cursor.js";
import { can } from "./permissions.js";
import { reconfirmActor, type ActorContext } from "./pipeline.js";

const DEFAULT_PAGE = 25;
/** Invitation lifetime (BR-TEN-013, API contracts: token lifetimes). */
const LIFETIME = sql`statement_timestamp() + interval '7 days'`;
/** Initial limits accepted with the specification (§G, D30; BR-TEN-024 from D32). Tunable from observed traffic. */
const ISSUE_LIMIT = { max: 50, windowSeconds: 3600 };
const LOOKUP_LIMIT = { max: 20, windowSeconds: 900 };

const digest = (token: string) => createHash("sha256").update(token).digest("hex");
const forbidden = () => apiError(403, "FORBIDDEN", "You do not have permission to do this.");
const invalidLink = () =>
  apiError(400, "INVITATION_INVALID", "This invitation is no longer valid. Ask for a new one.");
const notPending = () => apiError(409, "INVITATION_NOT_PENDING", "This invitation was already accepted or revoked.");

/** `s***@example.test`: enough for the invitee to recognize the address, not enough to learn it (§J). */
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

/** Re-reads the caller under the command's transaction (review CR-2): a demoted or deactivated caller is refused. */
async function inviter(tx: Transaction, actor: ActorContext) {
  const caller = await reconfirmActor(tx, actor);
  if (!can(caller.role, "invitations.manage")) throw forbidden();
  return caller;
}

/**
 * Invitations (REQ-TEN-005–007, WF-02). Issue, resend and revoke run in the workspace's unit of work with their audit
 * entry. The link secret is minted only by `deliver`, after commit, and only its SHA-256 hash is stored (D26): it never
 * reaches the audit log, the response, a queue or a log line (AC-TEN-040). Preview and accept find the invitation
 * through the hash-keyed lookup policy (D31), then act under that invitation's workspace context.
 */
@Injectable()
export class Invitations {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(IdentityDirectory) private readonly identity: IdentityDirectory,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
    @Inject(MailSender) private readonly mail: MailSender,
  ) {}

  /** Pending invitations, including expired ones that can still be resent (§J). */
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
   * REQ-TEN-005 under BR-TEN-012–015 and 024: one Pending invitation per address, replaced in place by a new one
   * (new role and expiry, earlier link void). Rate limits count every attempt and fail closed (TM-12).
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
      this.database.afterCommit(() => this.deliver(actor.workspaceId, row.id));
      return { row, caller };
    });
    const people = await this.identity.describeUsers([result.caller.userId]);
    return { data: view(result.row, people.get(result.caller.userId)?.name) };
  }

  /** REQ-TEN-006: restart the expiry and send a new link; the earlier one is void at once (BR-TEN-013, D26). */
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
      this.database.afterCommit(() => this.deliver(actor.workspaceId, current.id));
      const [inviterRow] = await tx
        .select({ userId: memberships.userId })
        .from(memberships)
        .where(and(eq(memberships.workspaceId, actor.workspaceId), eq(memberships.id, updated.invitedBy)));
      return { ...updated, inviterUserId: inviterRow?.userId };
    });
    const people = await this.identity.describeUsers(row.inviterUserId ? [row.inviterUserId] : []);
    return { data: view(row, row.inviterUserId ? people.get(row.inviterUserId)?.name : undefined) };
  }

  /** REQ-TEN-006 (W4): Pending becomes Revoked; the link stops working. */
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

  /** REQ-TEN-007, US-TEN-005: which workspace is inviting, before joining. Only for the invited address. */
  async preview(res: Response, userId: string, token: string) {
    await this.limitLookup(userId, res);
    const hash = digest(token);
    const workspaceId = await this.find(hash);
    const email = await this.callerEmail(userId);
    const found = await this.database.run({ workspaceId }, async (tx) => {
      const row = await this.usable(tx, workspaceId, hash, false);
      if (row.email !== email) throw mismatch(row.email);
      const [workspace] = await tx.select({ name: workspaces.name }).from(workspaces).where(eq(workspaces.id, workspaceId));
      const [inviterRow] = await tx
        .select({ userId: memberships.userId })
        .from(memberships)
        .where(and(eq(memberships.workspaceId, workspaceId), eq(memberships.id, row.invitedBy)));
      return { role: row.role, workspaceName: workspace?.name ?? "", inviterUserId: inviterRow?.userId };
    });
    const people = await this.identity.describeUsers(found.inviterUserId ? [found.inviterUserId] : []);
    return {
      data: {
        workspaceName: found.workspaceName,
        role: found.role,
        invitedByName: (found.inviterUserId && people.get(found.inviterUserId)?.name) || "A workspace admin",
      },
    };
  }

  /**
   * REQ-TEN-007 (W5, BR-TEN-003, 016): one transaction locks the invitation, creates the membership or reactivates the
   * Deactivated one with the invited role (same ID, so owned records stay), consumes the invitation and audits it.
   * A concurrent second accept waits on the lock, then finds it Accepted: 400 (AC-TEN-033).
   */
  async accept(res: Response, userId: string, token: string) {
    await this.limitLookup(userId, res);
    const hash = digest(token);
    const workspaceId = await this.find(hash);
    const email = await this.callerEmail(userId);
    const membershipId = await this.database.run({ workspaceId }, async (tx) => {
      const row = await this.usable(tx, workspaceId, hash, true);
      if (row.email !== email) throw mismatch(row.email);
      const [existing] = await tx
        .select({ id: memberships.id, status: memberships.status, version: memberships.version })
        .from(memberships)
        .where(and(eq(memberships.workspaceId, workspaceId), eq(memberships.userId, userId)))
        .for("update");
      // An Active member cannot hold a usable invitation (BR-TEN-015 at issue time); refuse rather than change roles.
      if (existing?.status === "ACTIVE") throw invalidLink();
      let id: string;
      let cleared: string[] = [];
      if (existing) {
        await tx
          .update(memberships)
          .set({ status: "ACTIVE", deactivatedAt: null, role: row.role, version: existing.version + 1 })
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
    });
    return { data: { workspaceId, membershipId } };
  }

  /**
   * D26 delivery, after the issuing transaction committed. Step 1: a short transaction mints the secret by storing
   * its hash, which voids any earlier link. Step 2: the send, outside any transaction. A failure is reported by the
   * unit of work without its details; the invitation stays Pending and can be resent (WF-02). From M07 this runs as
   * the `invitation-issued` consumer instead.
   */
  async deliver(workspaceId: string, invitationId: string) {
    const token = randomBytes(32).toString("base64url");
    const target = await this.database.run({ workspaceId }, async (tx) => {
      const [row] = await tx
        .update(invitations)
        .set({ tokenHash: digest(token) })
        .where(and(eq(invitations.workspaceId, workspaceId), eq(invitations.id, invitationId), eq(invitations.status, "PENDING")))
        .returning({ email: invitations.email, role: invitations.role, invitedBy: invitations.invitedBy });
      if (!row) return undefined;
      const [workspace] = await tx.select({ name: workspaces.name }).from(workspaces).where(eq(workspaces.id, workspaceId));
      const [inviterRow] = await tx
        .select({ userId: memberships.userId })
        .from(memberships)
        .where(and(eq(memberships.workspaceId, workspaceId), eq(memberships.id, row.invitedBy)));
      return { ...row, workspaceName: workspace?.name ?? "", inviterUserId: inviterRow?.userId };
    });
    if (!target) return;
    const people = await this.identity.describeUsers(target.inviterUserId ? [target.inviterUserId] : []);
    const inviterName = (target.inviterUserId && people.get(target.inviterUserId)?.name) || "A workspace admin";
    const role = { ADMIN: "an Admin", MANAGER: "a Manager", REP: "a Rep" }[target.role];
    const link = `${webOrigin()}/invitations/accept#token=${token}`;
    await this.mail.send({
      to: target.email,
      subject: "You are invited to a Folio CRM workspace",
      text:
        `${inviterName} invited you to join the workspace "${target.workspaceName}" on Folio CRM as ${role}.\n\n` +
        `Sign in or create an account with this email address, then open this link within 7 days:\n\n${link}\n\n` +
        "If you were not expecting this invitation, ignore this email.",
    });
  }

  private async limitIssue(actor: ActorContext, res: Response) {
    // BR-TEN-024: per workspace and per inviting user across workspaces; both fail closed (AC-TEN-049).
    await this.limiter.limit(res, { key: `tenancy:invite:workspace:${actor.workspaceId}`, ...ISSUE_LIMIT, failClosed: true });
    await this.limiter.limit(res, { key: `tenancy:invite:user:${actor.userId}`, ...ISSUE_LIMIT, failClosed: true });
  }

  private async limitLookup(userId: string, res: Response) {
    await this.limiter.limit(res, { key: `tenancy:invitation-lookup:${userId}`, ...LOOKUP_LIMIT, failClosed: true });
  }

  /** Bootstrap lookup (D31): the only row visible under this hash, or the generic invalid-link error. */
  private async find(hash: string): Promise<string> {
    const [row] = await this.database.run({ invitationTokenHash: hash }, (tx) =>
      tx.select({ workspaceId: invitations.workspaceId }).from(invitations).where(eq(invitations.tokenHash, hash)),
    );
    if (!row) throw invalidLink();
    return row.workspaceId;
  }

  /** Pending, unexpired, in an active workspace, and still carrying this hash; otherwise the generic 400. */
  private async usable(tx: Transaction, workspaceId: string, hash: string, forUpdate: boolean) {
    const query = tx
      .select({ ...columns, workspaceStatus: workspaces.status })
      .from(invitations)
      .innerJoin(workspaces, eq(workspaces.id, invitations.workspaceId))
      .where(and(eq(invitations.workspaceId, workspaceId), eq(invitations.tokenHash, hash)));
    const [row] = (await (forUpdate ? query.for("update", { of: invitations }) : query)) as Array<
      InvitationRow & { workspaceStatus: string }
    >;
    if (row?.status !== "PENDING" || row.expired || row.workspaceStatus !== "ACTIVE") throw invalidLink();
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

  /** The signed-in user's normalized email. Sessions exist only for verified accounts (AC-IDN-004), so it is verified. */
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
