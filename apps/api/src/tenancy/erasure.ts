import { Inject, Injectable } from "@nestjs/common";
import { readErasureWaitingDays } from "@folio/config/env";
import type { RequestErasureInput, WorkspaceRole } from "@folio/contracts/tenancy";
import { workspaceMemberships as memberships, workspaces } from "@folio/database/schema/tenancy";
import { and, eq, sql } from "drizzle-orm";
import type { Request, Response } from "express";
import { append } from "../audit/public.js";
import { IdentityDirectory, RequestAuthentication, requestWorkspaceErasedMail } from "../auth/public.js";
import { Database, RateLimiter, apiError, notFound, outbox, type Transaction } from "../platform/public.js";
import { erasureRequested } from "./erasure-mail.js";
import { can } from "./permissions.js";
import { reconfirmActor, type ActorContext } from "./pipeline.js";

/** Initial limit, accepted with the specification and tunable from observed traffic. */
const REQUEST_LIMIT = { max: 5, windowSeconds: 3600 };

const forbidden = () => apiError(403, "FORBIDDEN", "Only an Owner can erase this workspace.");
const mismatch = () => apiError(400, "CONFIRMATION_MISMATCH", "The password or the workspace name is not correct.");

/**
 * The switch that starts or stops a workspace's erasure (BR-TEN-023). The run itself belongs to Platform's runner,
 * which marks `erasure_started_at`; from then on cancellation is refused.
 */
@Injectable()
export class Erasure {
  private readonly waitingDays = readErasureWaitingDays(process.env);

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
    @Inject(IdentityDirectory) private readonly identity: IdentityDirectory,
    @Inject(RequestAuthentication) private readonly auth: RequestAuthentication,
  ) {}

  /**
   * Re-authenticates the Owner, then in one transaction moves the workspace to Erasure requested, audits it and asks
   * for the confirmation email. A wrong password or name changes nothing. Members lose access on commit.
   */
  async request(res: Response, actor: ActorContext, input: RequestErasureInput) {
    await this.limiter.limit(res, { name: "workspace-erasure", key: `tenancy:erasure:${actor.userId}`, ...REQUEST_LIMIT, failClosed: true });
    // The hash runs before the transaction opens, so no lock waits on it.
    const passwordMatches = await this.identity.confirmPassword(actor.userId, input.password);
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const [current] = await tx
        .select({ name: workspaces.name, status: workspaces.status })
        .from(workspaces)
        .where(eq(workspaces.id, actor.workspaceId))
        .for("update");
      if (!current) throw notFound();
      const caller = await reconfirmActor(tx, actor);
      if (!can(caller, "workspace.erase")) throw forbidden();
      if (!passwordMatches || input.confirmName !== current.name) throw mismatch();
      const [row] = await tx
        .update(workspaces)
        .set({
          status: "ERASURE_REQUESTED",
          erasureRequestedAt: sql`statement_timestamp()`,
          erasureDueAt: sql`statement_timestamp() + make_interval(days => ${this.waitingDays})`,
          erasureRequestedBy: caller.membershipId,
          version: sql`${workspaces.version} + 1`,
          updatedAt: sql`statement_timestamp()`,
        })
        .where(and(eq(workspaces.id, actor.workspaceId), eq(workspaces.status, "ACTIVE")))
        .returning({ erasureDueAt: workspaces.erasureDueAt });
      if (!row?.erasureDueAt) throw apiError(409, "ALREADY_REQUESTED", "Erasure of this workspace is already requested.");
      const erasureDueAt = row.erasureDueAt.toISOString();
      await append(
        tx,
        { type: "MEMBER", workspaceId: actor.workspaceId, membershipId: caller.membershipId },
        { action: "workspace.erasure-requested", entityType: "workspace", entityId: actor.workspaceId, changes: { erasureDueAt } },
      );
      await outbox.add(tx, { ...erasureRequested, payload: { workspaceId: actor.workspaceId }, actorMembershipId: caller.membershipId });
      return { data: { erasureDueAt } };
    });
  }

  /**
   * Returns the workspace to Active. Resolves the caller itself, because the workspace pipeline hides a workspace
   * awaiting erasure from everyone (BR-TEN-023): only its Owners may reach it, and only here.
   */
  async cancel(req: Request, workspaceId: string): Promise<void> {
    this.auth.assertBrowserCommand(req);
    const { userId } = await this.auth.authenticate(req);
    await this.database.run({ workspaceId }, async (tx) => {
      const [current] = await tx
        .select({ status: workspaces.status, startedAt: workspaces.erasureStartedAt })
        .from(workspaces)
        .where(eq(workspaces.id, workspaceId))
        .for("update");
      const [member] = current
        ? await tx
            .select({ id: memberships.id, role: memberships.role })
            .from(memberships)
            .where(and(eq(memberships.workspaceId, workspaceId), eq(memberships.userId, userId), eq(memberships.status, "ACTIVE")))
        : [];
      if (!current || !member) throw notFound();
      if (!can({ role: member.role as WorkspaceRole }, "workspace.erase")) throw forbidden();
      if (current.status !== "ERASURE_REQUESTED") throw apiError(409, "NOT_REQUESTED", "Erasure of this workspace is not requested.");
      if (current.startedAt) throw apiError(409, "ERASURE_STARTED", "Erasure has started and can no longer be cancelled.");
      await tx
        .update(workspaces)
        .set({
          status: "ACTIVE",
          erasureRequestedAt: null,
          erasureDueAt: null,
          erasureRequestedBy: null,
          version: sql`${workspaces.version} + 1`,
          updatedAt: sql`statement_timestamp()`,
        })
        .where(eq(workspaces.id, workspaceId));
      await append(
        tx,
        { type: "MEMBER", workspaceId, membershipId: member.id },
        { action: "workspace.erasure-cancelled", entityType: "workspace", entityId: workspaceId, changes: {} },
      );
    });
  }
}

/**
 * Tenancy's erasure-completion callback for Platform's runner: in the runner's transaction, asks Identity to tell the
 * requester their workspace is gone.
 */
export const requestErasureCompletionMail = (tx: Transaction, requesterUserId: string) =>
  requestWorkspaceErasedMail(tx, requesterUserId);
