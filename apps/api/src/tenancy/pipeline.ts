import {
  type CanActivate,
  type ExecutionContext,
  Inject,
  Injectable,
  SetMetadata,
  applyDecorators,
  UseGuards,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { WorkspaceRole } from "@folio/contracts/tenancy";
import { customRoleGrants, workspaceMemberships as memberships, workspaces } from "@folio/database/schema/tenancy";
import { and, eq } from "drizzle-orm";
import type { Request } from "express";
import { RequestAuthentication, accountsWithMfa } from "../auth/public.js";
import { Database, Entitlements, FeatureAccess, apiError, describeRequest, notFound, workspaceLocked, type ClosedModules, type Closure, type Transaction, type ModuleKey } from "../platform/public.js";
import { can, isClosed, permissionModule, type Grants, type Permission } from "./permissions.js";

/** The resolved caller of a workspace request. Never taken from the client. */
export interface ActorContext {
  workspaceId: string;
  membershipId: string;
  userId: string;
  role: WorkspaceRole;
  /** Present for a `CUSTOM` role: its grants as of this transaction. Without them a custom role holds nothing. */
  grants?: Grants | undefined;
  /** What the route lets a caller do while the workspace is suspended; the operation passes it on when it reads the caller again. */
  whileSuspended?: SuspendedAccess | undefined;
  /** The modules the workspace can't use, as the request found them; the operation passes them on in the same way. */
  closed?: ClosedModules | undefined;
}
/** Whom to read again, with what the request found out about the workspace. */
export type ActorReference = Pick<ActorContext, "userId" | "workspaceId" | "whileSuspended" | "closed">;

/** Who may still use a route of a suspended workspace (BR-OPS-014). */
export type SuspendedAccess = "OWNER" | "MEMBER";

/** Told only to an active member of the workspace, or to the holder of its key: for everyone else it does not exist. */
export const workspaceSuspended = () => apiError(403, "WORKSPACE_SUSPENDED", "This workspace is suspended. Its Owner can sort this out with Folio.");

/** The workspace asks for two-step sign-in and the member has none (BR-IDN-011). Told only to an active member. */
export const mfaSetupRequired = () => apiError(403, "MFA_SETUP_REQUIRED", "This workspace requires two-step sign-in. Turn it on for your account to continue.");

/**
 * Refuses a member without two-step sign-in where the workspace requires it. Read on every request, so turning it off
 * closes the workspace again at once. The demo account is not excepted: the policy can't be turned on where it is a member.
 */
export async function assertMfaPolicy(tx: Transaction, requireMfa: boolean, userId: string): Promise<void> {
  if (requireMfa && !(await accountsWithMfa(tx, [userId])).has(userId)) throw mfaSetupRequired();
}

/** 402, so that an Owner knows it is a matter of the plan. */
export const moduleNotIncluded = () => apiError(402, "MODULE_NOT_INCLUDED", "Your plan does not include this. An owner can change the plan in Billing.");
const refusalOf = (closure: Closure) => (closure === "HIDDEN" ? notFound() : moduleNotIncluded());

/** Refuses what belongs to a module the workspace can't use, where the route itself can't tell. */
export function assertOpen({ closed }: Pick<ActorContext, "closed">, module: ModuleKey): void {
  const closure = closed?.get(module);
  if (closure) throw refusalOf(closure);
}

/**
 * A custom role's grants, read in the caller's unit of work so an edit applies on the holder's next request
 * (BR-TEN-036). Undefined for a built-in role.
 */
export async function grantsOf(tx: Transaction, workspaceId: string, customRoleId: string | null): Promise<Grants | undefined> {
  if (!customRoleId) return undefined;
  const rows = await tx
    .select({ permission: customRoleGrants.permission, scope: customRoleGrants.scope })
    .from(customRoleGrants)
    .where(and(eq(customRoleGrants.workspaceId, workspaceId), eq(customRoleGrants.roleId, customRoleId)));
  return new Map(rows.map((row) => [row.permission, row.scope]));
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PERMISSION = "folio:permission";
const WHILE_SUSPENDED = "folio:while-suspended";
const COMMAND_QUERY = "folio:command-query";
const MULTIPART = "folio:multipart";
const WORKS_WHEN_LOCKED = "folio:works-when-locked";
const READS_ONLY = "folio:reads-only";
const PART_OF = "folio:part-of";
const SAFE = new Set(["GET", "HEAD"]);

/**
 * Active membership in an active workspace, or 404 (BR-TEN-023: hidden looks missing); 403 for a member without the
 * two-step sign-in the workspace requires, on every route without exception; 403 while the workspace is suspended,
 * except for those `whileSuspended` names. `tx` must carry the workspace's context, so RLS limits every read
 * to that workspace.
 */
export async function resolveActor(tx: Transaction, { userId, workspaceId, whileSuspended, closed }: ActorReference): Promise<ActorContext> {
  const [row] = await tx
    .select({ membershipId: memberships.id, role: memberships.role, customRoleId: memberships.customRoleId, suspendedAt: workspaces.suspendedAt, requireMfa: workspaces.requireMfa })
    .from(memberships)
    .innerJoin(workspaces, eq(workspaces.id, memberships.workspaceId))
    .where(
      and(
        eq(memberships.workspaceId, workspaceId),
        eq(memberships.userId, userId),
        eq(memberships.status, "ACTIVE"),
        eq(workspaces.status, "ACTIVE"),
      ),
    );
  if (!row) throw notFound();
  // Before the suspension, whose own page is a request to the workspace too.
  await assertMfaPolicy(tx, row.requireMfa, userId);
  if (row.suspendedAt && whileSuspended !== "MEMBER" && !(whileSuspended === "OWNER" && row.role === "OWNER")) throw workspaceSuspended();
  const actor: ActorContext = { workspaceId, userId, membershipId: row.membershipId, role: row.role as WorkspaceRole };
  if (row.role === "CUSTOM") actor.grants = await grantsOf(tx, workspaceId, row.customRoleId);
  if (whileSuspended) actor.whileSuspended = whileSuspended;
  if (closed) actor.closed = closed;
  return actor;
}

/**
 * Re-reads the actor inside a command's own transaction, after it has taken its locks, so a member demoted or
 * deactivated since the pipeline ran (in an earlier transaction) acts with their current rights only. Returns the
 * actor with the current role, or 404 when the membership or workspace is no longer active.
 */
export async function reconfirmActor(tx: Transaction, actor: ActorContext): Promise<ActorContext> {
  const current = await resolveActor(tx, actor);
  if (current.membershipId !== actor.membershipId) throw notFound();
  return current;
}

/** The actor the pipeline attached to this request. */
export function actorOf(req: Request): ActorContext {
  const actor = (req as Request & { actor?: ActorContext }).actor;
  if (!actor) throw new Error("Route is missing the workspace pipeline.");
  return actor;
}

/**
 * Request pipeline for workspace routes: a well-formed workspace ID (400), Origin and CSRF on unsafe methods (403),
 * authentication (401), an active membership (404), two-step sign-in where the
 * workspace requires it (403), a workspace that is not suspended (403), a module that is open to
 * the workspace (404 while nobody has it, 402 when the plan lacks it), the role permission (403), then, for a change, a
 * workspace that is not locked for payment (402). Runs before the controller, so a refused request never reaches it. Membership is re-read on every request, never cached.
 */
@Injectable()
export class WorkspacePipeline implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(RequestAuthentication) private readonly auth: RequestAuthentication,
    @Inject(Database) private readonly database: Database,
    @Inject(Entitlements) private readonly entitlements: Entitlements,
    @Inject(FeatureAccess) private readonly access: FeatureAccess,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const allowed = this.reflector.get<Permission[] | undefined>(PERMISSION, context.getHandler());
    if (!allowed?.length) throw new Error("Workspace route without a declared permission.");
    const req = context.switchToHttp().getRequest<Request & { actor?: ActorContext }>();
    const workspaceId = req.params.workspaceId;
    if (typeof workspaceId !== "string" || !uuid.test(workspaceId)) {
      throw apiError(400, "INVALID_INPUT", "Invalid workspace ID.");
    }
    if (!SAFE.has(req.method)) {
      const allowedQuery = this.reflector.get<string[] | undefined>(COMMAND_QUERY, context.getHandler()) ?? [];
      const multipart = this.reflector.get<boolean | undefined>(MULTIPART, context.getHandler()) === true;
      this.auth.assertBrowserCommand(req, allowedQuery, multipart ? "multipart" : "json");
    }
    const { userId } = await this.auth.authenticate(req, { reads: readsOnly(context.getHandler()) });
    const id = workspaceId.toLowerCase();
    const changes = !SAFE.has(req.method) && !worksWhenLocked(context.getHandler());
    const part = partOf(context.getClass(), context.getHandler());
    const { actor, locked, featureOff } = await this.database.run({ workspaceId: id }, async (tx) => {
      const whileSuspended = worksWhileSuspended(context.getHandler());
      const member = await resolveActor(tx, { userId, workspaceId: id, whileSuspended });
      const closed = await this.access.closed(tx, id);
      return {
        actor: { ...member, closed },
        locked: changes && (await this.entitlements.isLocked(id)),
        featureOff: part?.flag !== undefined && !(await this.access.features(tx, id, closed)).includes(part.flag),
      };
    });
    describeRequest({ workspaceId: actor.workspaceId, membershipId: actor.membershipId });
    if (part) assertOpen(actor, part.module);
    if (featureOff) throw notFound();
    if (allowed.every((permission) => isClosed(actor, permission))) {
      const reasons = allowed.map((permission) => actor.closed.get(permissionModule(permission) as ModuleKey));
      throw refusalOf(reasons.includes("NOT_INCLUDED") ? "NOT_INCLUDED" : "HIDDEN");
    }
    if (!allowed.some((permission) => can(actor, permission))) {
      throw apiError(403, "FORBIDDEN", "You do not have permission to do this.");
    }
    if (locked) throw workspaceLocked();
    req.actor = actor;
    return true;
  }
}

/**
 * Declares the permissions a workspace route accepts (any one suffices) and runs the pipeline before it. Finer rules,
 * such as which roles an Admin may change, stay with the operation.
 */
export function RequirePermission(...permissions: [Permission, ...Permission[]]) {
  return applyDecorators(SetMetadata(PERMISSION, permissions), UseGuards(WorkspacePipeline));
}

/**
 * Says which module the routes of a controller, or one route, belong to where their permissions don't. With `flag` the
 * route answers 404 as well while that flag is off for the workspace.
 */
export function PartOf(module: ModuleKey, flag?: string) {
  return SetMetadata(PART_OF, { module, flag } satisfies Part);
}
interface Part {
  module: ModuleKey;
  flag?: string | undefined;
}

/** What a route was declared to be part of; what its handler says comes before what its controller says. */
export function partOf(controller: object, handler: object): Part | undefined {
  return Reflect.getMetadata(PART_OF, handler) ?? Reflect.getMetadata(PART_OF, controller);
}

/**
 * Lets one unsafe workspace route accept the named query parameters (for example `expectedVersion` on an archive,
 * whose DELETE carries no body). The route must validate its query strictly; every other command still refuses any.
 */
export function AcceptsCommandQuery(...names: [string, ...string[]]) {
  return SetMetadata(COMMAND_QUERY, names);
}

/**
 * Lets one unsafe workspace route take a `multipart/form-data` body (a file upload) instead of JSON; Origin and CSRF
 * are checked as for any command. The route must read the body itself, with its own limits, and refuse any other type.
 */
export function AcceptsMultipart() {
  return SetMetadata(MULTIPART, true);
}

/**
 * Lets an unsafe workspace route run while the workspace is locked for payment (BR-BIL-004): one that only reads, makes
 * an export, pays, takes access away, or erases the workspace. Every other command is refused.
 */
export function WorksWhenLocked() {
  return SetMetadata(WORKS_WHEN_LOCKED, true);
}

/** Says that a route changes nothing although its method could: a search or a filter sent as a body. */
export function ReadsOnly() {
  return SetMetadata(READS_ONLY, true);
}

/** Whether the route was declared to change nothing. */
export function readsOnly(handler: object): boolean {
  return Reflect.getMetadata(READS_ONLY, handler) === true;
}

/** Whether the route runs while the workspace is locked. */
export function worksWhenLocked(handler: object): boolean {
  return Reflect.getMetadata(WORKS_WHEN_LOCKED, handler) === true;
}

/**
 * Keeps a workspace route open while the workspace is suspended (BR-OPS-014): to its Owners, who may still see to the
 * subscription, take their data and erase the workspace, or to every member, who may learn that it is suspended.
 */
export function WorksWhileSuspended(access: SuspendedAccess) {
  return SetMetadata(WHILE_SUSPENDED, access);
}

/** Who may use the route while the workspace is suspended; undefined for nobody. */
export function worksWhileSuspended(handler: object): SuspendedAccess | undefined {
  return Reflect.getMetadata(WHILE_SUSPENDED, handler);
}

/** The query parameters a command route accepts, for the route check. */
export function declaredCommandQuery(handler: object): string[] {
  return Reflect.getMetadata(COMMAND_QUERY, handler) ?? [];
}

/** The permissions a handler declared, for the catalogue check. */
export function declaredPermissions(handler: object): string[] {
  return Reflect.getMetadata(PERMISSION, handler) ?? [];
}
