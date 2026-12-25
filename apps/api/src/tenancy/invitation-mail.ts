import { createHash, randomBytes } from "node:crypto";
import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { invitations, workspaceMemberships as memberships, workspaces } from "@folio/database/schema/tenancy";
import { and, eq, gt, sql } from "drizzle-orm";
import { IdentityDirectory, webOrigin } from "../auth/public.js";
import { EventHandlers, mailBody, outbox, type MailMessage, type StoredEvent, type Transaction } from "../platform/public.js";

const invitationIssued = { type: "tenancy.invitation-issued", version: 1 } as const;

/** Asks for the invitation's email in the caller's transaction. The event carries the ID only, never a link. */
export const requestInvitationMail = (tx: Transaction, invitationId: string, actorMembershipId: string) =>
  outbox.add(tx, { ...invitationIssued, payload: { invitationId }, actorMembershipId });

/**
 * Sends invitation links. Each send makes a new secret and stores only its hash, which ends the link sent before
 * (BR-TEN-013). Runs in the worker.
 */
@Injectable()
export class InvitationMail implements OnModuleInit {
  constructor(
    @Inject(EventHandlers) private readonly handlers: EventHandlers,
    @Inject(IdentityDirectory) private readonly identity: IdentityDirectory,
  ) {}

  onModuleInit() {
    this.handlers.register({ name: "tenancy.invitation-email", ...invitationIssued, prepare: (tx, event) => this.prepare(tx, event) });
  }

  /** Null when the invitation was accepted, revoked or has expired since, or its workspace is closed. */
  private async prepare(tx: Transaction, event: StoredEvent): Promise<MailMessage | null> {
    const invitationId = (event.payload as { invitationId?: unknown } | null)?.invitationId;
    if (typeof invitationId !== "string" || !event.workspaceId) return null;
    const [workspace] = await tx
      .select({ name: workspaces.name, status: workspaces.status, suspendedAt: workspaces.suspendedAt })
      .from(workspaces)
      .where(eq(workspaces.id, event.workspaceId));
    if (workspace?.status !== "ACTIVE" || workspace.suspendedAt) return null;
    const token = randomBytes(32).toString("base64url");
    const [row] = await tx
      .update(invitations)
      .set({ tokenHash: createHash("sha256").update(token).digest("hex") })
      .where(
        and(
          eq(invitations.workspaceId, event.workspaceId),
          eq(invitations.id, invitationId),
          eq(invitations.status, "PENDING"),
          gt(invitations.expiresAt, sql`statement_timestamp()`),
        ),
      )
      .returning({ email: invitations.email, role: invitations.role, invitedBy: invitations.invitedBy });
    if (!row) return null;
    const [inviter] = await tx
      .select({ userId: memberships.userId })
      .from(memberships)
      .where(and(eq(memberships.workspaceId, event.workspaceId), eq(memberships.id, row.invitedBy)));
    const people = await this.identity.describeUsers(inviter ? [inviter.userId] : [], tx);
    const inviterName = (inviter && people.get(inviter.userId)?.name) || "A workspace admin";
    const role = { ADMIN: "an Admin", MANAGER: "a Manager", REP: "a Rep" }[row.role];
    return {
      to: row.email,
      subject: "You are invited to a Folio CRM workspace",
      ...mailBody([
        `${inviterName} invited you to join the workspace "${workspace.name}" on Folio CRM as ${role}.`,
        "Sign in or create an account with this email address, then open the link within 7 days.",
        { label: "Accept the invitation", url: `${webOrigin()}/invitations/accept#token=${token}` },
        "If you were not expecting this invitation, ignore this email.",
      ]),
    };
  }
}
