import { Inject, Injectable } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { FeatureAccess, Participants, apiError, defineKind, type ClosedModules, type EventActor, type Transaction } from "../platform/public.js";
import { can, isAdministrator, isClosed, type Permission } from "./permissions.js";
import type { ActorContext } from "./pipeline.js";
import { RecordScope, recordScope } from "./scope.js";

/** A connection, API key or automation rule acting in a workspace. Never a record owner. */
export interface DelegatedPrincipal {
  kind: "INTEGRATION" | "AUTOMATION";
  workspaceId: string;
  /** The connection, key or rule. */
  id: string;
  /** For automation: the run that acts, the run that started its chain, and how many runs led to it. */
  runId?: string;
  originRunId?: string;
  depth?: number;
  source?: "CONNECTION" | "API_KEY" | "FORM";
  ceiling: ReadonlySet<Permission>;
  /** The modules the workspace can't use, as `PrincipalResolvers.reconfirm` found them. */
  closed?: ClosedModules | undefined;
  visibility: "WORKSPACE" | "NONE";
  /** A snapshot name for audit, at most 100 characters, never a secret. */
  label: string;
}

/**
 * Who runs a command. Only commands a non-member may call accept a `Principal`; a function that takes `ActorContext`
 * (the `MEMBER` case) cannot be reached by an integration or a rule, and the type checker enforces it.
 */
export type Principal = ({ kind: "MEMBER" } & ActorContext) | DelegatedPrincipal;

/**
 * Who calls a command that members and delegated principals share: a member as the pipeline read them, or a principal
 * that `PrincipalResolvers.reconfirm` returned in the same unit of work. The command does not re-read a principal.
 */
export type Caller = ActorContext | DelegatedPrincipal;
export const isDelegated = (caller: Caller): caller is DelegatedPrincipal => "ceiling" in caller;

/** As a principal, for a command that accepts either. */
export const memberPrincipal = (actor: ActorContext): Principal => ({ kind: "MEMBER", ...actor });

/**
 * The only permissions an integration or a rule may hold (owner decision D117). Every other permission, including any
 * added later, is not delegable unless its own specification says so.
 */
export const delegablePermissions: ReadonlySet<Permission> = new Set<Permission>([
  "leads.create", "leads.read", "leads.update", "leads.assign",
  "contacts.create", "contacts.read", "contacts.update",
  "companies.create", "companies.read", "companies.update",
  "deals.create", "deals.read", "deals.update",
  "activities.log", "activities.read", "activities.update",
  "tasks.create", "tasks.read", "tasks.update",
]);

/** Members by the role matrix; integrations and rules only within their ceiling, and only for delegable permissions. */
export function principalCan(principal: Caller, permission: Permission): boolean {
  if (!isDelegated(principal)) return can(principal, permission);
  return principal.ceiling.has(permission) && delegablePermissions.has(permission) && !isClosed(principal, permission);
}

/**
 * Refuses a ceiling a creator may not grant: a non-delegable permission, one the creator does not hold, or
 * workspace-wide visibility from a creator who cannot see the whole workspace (Owner and Admin can).
 */
export function assertGrantableCeiling(creator: ActorContext, ceiling: Iterable<Permission>, visibility: "WORKSPACE" | "NONE") {
  for (const permission of ceiling) {
    if (!delegablePermissions.has(permission)) {
      throw apiError(400, "PERMISSION_NOT_DELEGABLE", `The permission ${permission} cannot be given to an integration or a rule.`);
    }
    if (!can(creator, permission)) {
      throw apiError(403, "FORBIDDEN", `You cannot give a permission you do not hold (${permission}).`);
    }
  }
  if (visibility === "WORKSPACE" && !isAdministrator(creator)) {
    throw apiError(403, "FORBIDDEN", "Only an Owner or Admin can give workspace-wide visibility.");
  }
}

/**
 * Members: what `permission` reaches for them. Integrations and rules: everything, or nothing they did not create in
 * this command; never more than their ceiling.
 */
export async function principalScope(tx: Transaction, principal: Caller, permission: Permission): Promise<RecordScope> {
  if (!isDelegated(principal)) return recordScope(tx, principal, permission);
  if (!principalCan(principal, permission)) return RecordScope.of([]);
  return RecordScope.of(principal.visibility === "WORKSPACE" ? null : []);
}

/** The audit actor for a principal. */
export function auditActorOf(principal: Caller) {
  return !isDelegated(principal)
    ? ({ type: "MEMBER", workspaceId: principal.workspaceId, membershipId: principal.membershipId } as const)
    : ({
        type: principal.kind,
        workspaceId: principal.workspaceId,
        id: principal.id,
        label: principal.label,
        ...(principal.runId ? { runId: principal.runId } : {}),
      } as const);
}

/** The event envelope's actor fields for a principal. What a run causes is one step further down its chain (BR-AUT-008). */
export function eventActorOf(principal: Caller): EventActor {
  if (!isDelegated(principal)) return { actorMembershipId: principal.membershipId };
  const actor: EventActor = { actorMembershipId: null, actor: { kind: principal.kind, id: principal.id } };
  if (principal.kind === "AUTOMATION") {
    actor.causationDepth = (principal.depth ?? 0) + 1;
    const origin = principal.originRunId ?? principal.runId;
    if (origin) actor.originRunId = origin;
  }
  return actor;
}

/**
 * Turns a stored credential or rule version into a principal, and re-reads it inside a command's unit of work. The
 * module that owns the credential registers one: Integrations for keys and connections, Automation for rules.
 */
export interface PrincipalResolver {
  /** `<context>.<what>`, for example `integrations.api-key`. */
  name: string;
  kind: DelegatedPrincipal["kind"];
  /**
   * The principal as it is now, or null when its credential or rule was revoked, disabled or deleted. Reads in `tx`,
   * which carries the principal's workspace context.
   */
  reconfirm(tx: Transaction, principal: DelegatedPrincipal): Promise<DelegatedPrincipal | null>;
}

/** The participant kind through which Integrations and Automation resolve their principals. */
export const PrincipalResolverParticipants = defineKind<PrincipalResolver>("principal-resolver", { owner: "tenancy" });

/**
 * Where resolvers register, at start-up only. Tenancy does not know their modules; a principal whose resolver is
 * missing is refused.
 */
@Injectable()
export class PrincipalResolvers {
  constructor(
    @Inject(Participants) private readonly participants: Participants,
    @Inject(FeatureAccess) private readonly access: FeatureAccess,
  ) {}

  register(resolver: PrincipalResolver) {
    this.participants.register(PrincipalResolverParticipants, { name: resolver.name, impl: resolver });
  }

  /**
   * Re-reads the principal in the command's unit of work, so a revocation committed before this point refuses it, and
   * checks the permission against the ceiling as it is now. Members go through `reconfirmActor` instead. Throws 403
   * when the principal is gone or lacks the permission; the caller's work then rolls back.
   */
  async reconfirm(tx: Transaction, principal: DelegatedPrincipal, resolverName: string, permission: Permission): Promise<DelegatedPrincipal> {
    // The principal must belong to the workspace this unit of work is for, whatever the caller passed.
    const { rows } = await tx.execute<{ id: string | null }>(sql`select nullif(current_setting('app.workspace_id', true), '') as id`);
    if (rows[0]?.id !== principal.workspaceId) {
      throw apiError(403, "PRINCIPAL_REVOKED", "This integration or rule can no longer act in the workspace.");
    }
    const resolver = this.participants.find(PrincipalResolverParticipants, resolverName);
    const found = resolver?.kind === principal.kind ? await resolver.reconfirm(tx, principal) : null;
    if (!found || found.workspaceId !== principal.workspaceId || found.id !== principal.id) {
      throw apiError(403, "PRINCIPAL_REVOKED", "This integration or rule can no longer act in the workspace.");
    }
    const current = { ...found, closed: await this.access.closed(tx, found.workspaceId) };
    if (!principalCan(current, permission)) throw apiError(403, "FORBIDDEN", "This integration or rule may not do this.");
    return current;
  }
}
