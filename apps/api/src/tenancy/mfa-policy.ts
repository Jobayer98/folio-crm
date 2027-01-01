import { Inject, Injectable } from "@nestjs/common";
import type { WorkspaceMfaPolicyInput } from "@folio/contracts/tenancy";
import { workspaceMemberships as memberships, workspaces } from "@folio/database/schema/tenancy";
import { and, eq } from "drizzle-orm";
import { append } from "../audit/public.js";
import { IdentityDirectory, accountsWithMfa } from "../auth/public.js";
import { Database, apiError, notFound, type Transaction } from "../platform/public.js";
import { can } from "./permissions.js";
import { reconfirmActor, type ActorContext } from "./pipeline.js";
import type { WorkspaceMfaPolicy, WorkspaceMfaPolicyResponse } from "./types.js";

/** Names shown of members who still have to set it up; the count covers the rest. */
export const MISSING_SHOWN = 20;

/** What the Owner sees of the policy: the names of those it closes the workspace to, in alphabetical order. */
export function policyView(input: { requireMfa: boolean; callerId: string; members: ReadonlyArray<{ userId: string; name: string }>; withMfa: ReadonlySet<string> }): WorkspaceMfaPolicy {
  const missing = input.members.filter(({ userId }) => !input.withMfa.has(userId)).map(({ name }) => name).sort((a, b) => a.localeCompare(b, "en"));
  return {
    requireMfa: input.requireMfa,
    ownMfa: input.withMfa.has(input.callerId),
    memberCount: input.members.length,
    missingCount: missing.length,
    missing: missing.slice(0, MISSING_SHOWN),
  };
}

export type PolicyRefusal = "OWNER_MFA_NEEDED" | "DEMO_MEMBER";
/**
 * Why the policy can't be turned on; null when it can. The Owner who does it must have two-step sign-in, or they would
 * lock themselves out (BR-IDN-011). The shared demo account can never have it, so its visitors would lose the workspace.
 */
export function refusalToRequire(state: { ownMfa: boolean; demoIsMember: boolean }): PolicyRefusal | null {
  if (!state.ownMfa) return "OWNER_MFA_NEEDED";
  return state.demoIsMember ? "DEMO_MEMBER" : null;
}
const refusalText: Record<PolicyRefusal, string> = {
  OWNER_MFA_NEEDED: "Turn on two-step sign-in for your own account first.",
  DEMO_MEMBER: "This workspace is open to visitors of the demo, who can't use two-step sign-in.",
};

/** The Owner's rule that every member needs two-step sign-in. `resolveActor` enforces it on every request. */
@Injectable()
export class MfaPolicy {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(IdentityDirectory) private readonly identity: IdentityDirectory,
  ) {}

  async get(actor: ActorContext): Promise<WorkspaceMfaPolicyResponse> {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const [row] = await tx.select({ requireMfa: workspaces.requireMfa }).from(workspaces).where(eq(workspaces.id, actor.workspaceId));
      if (!row) throw notFound();
      return { data: await this.view(tx, actor, row.requireMfa) };
    });
  }

  /** Applies from every member's next request. Setting what is set already changes and records nothing. */
  async set(actor: ActorContext, { requireMfa }: WorkspaceMfaPolicyInput): Promise<WorkspaceMfaPolicyResponse> {
    const { workspaceId } = actor;
    return this.database.run({ workspaceId }, async (tx) => {
      const [current] = await tx
        .select({ requireMfa: workspaces.requireMfa })
        .from(workspaces)
        .where(eq(workspaces.id, workspaceId))
        .for("update");
      if (!current) throw notFound();
      // The pipeline read the role in an earlier transaction; re-check it under the row lock.
      const caller = await reconfirmActor(tx, actor);
      if (!can(caller, "workspace.mfa.manage")) throw apiError(403, "FORBIDDEN", "Only an Owner can require two-step sign-in.");
      if (current.requireMfa !== requireMfa) {
        if (requireMfa) await this.assertCanRequire(tx, caller);
        // Not a new version: it is no part of the settings that the version guards, and whoever edits those keeps their work.
        await tx.update(workspaces).set({ requireMfa }).where(eq(workspaces.id, workspaceId));
        await append(
          tx,
          { type: "MEMBER", workspaceId, membershipId: caller.membershipId },
          {
            action: "workspace.mfa-required-changed",
            entityType: "workspace",
            entityId: workspaceId,
            changes: { requireMfa: { old: current.requireMfa, new: requireMfa } },
          },
        );
      }
      return { data: await this.view(tx, caller, requireMfa) };
    });
  }

  private async assertCanRequire(tx: Transaction, caller: ActorContext): Promise<void> {
    const ownMfa = (await accountsWithMfa(tx, [caller.userId])).has(caller.userId);
    const demo = await this.identity.demoVisitorId(tx);
    const demoIsMember = demo !== null && (await activeUserIds(tx, caller.workspaceId)).includes(demo);
    const refusal = refusalToRequire({ ownMfa, demoIsMember });
    if (refusal) throw apiError(409, refusal, refusalText[refusal]);
  }

  private async view(tx: Transaction, caller: ActorContext, requireMfa: boolean): Promise<WorkspaceMfaPolicy> {
    const userIds = await activeUserIds(tx, caller.workspaceId);
    const withMfa = await accountsWithMfa(tx, userIds);
    const people = await this.identity.describeUsers(userIds, tx);
    const members = userIds.map((userId) => ({ userId, name: people.get(userId)?.name ?? "Unknown member" }));
    return policyView({ requireMfa, callerId: caller.userId, members, withMfa });
  }
}

async function activeUserIds(tx: Transaction, workspaceId: string): Promise<string[]> {
  const rows = await tx
    .select({ userId: memberships.userId })
    .from(memberships)
    .where(and(eq(memberships.workspaceId, workspaceId), eq(memberships.status, "ACTIVE")));
  return rows.map((row) => row.userId);
}
