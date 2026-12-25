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
import { RequestAuthentication } from "../auth/public.js";
import { Database, Entitlements, apiError, describeRequest, notFound, workspaceLocked, type Transaction } from "../platform/public.js";
import { can, type Grants, type Permission } from "./permissions.js";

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
}

/** Who may still use a route of a suspended workspace (BR-OPS-014). */
export type SuspendedAccess = "OWNER" | "MEMBER";

/** Told only to an active member of the workspace, or to the holder of its key: for everyone else it does not exist. */
export const workspaceSuspended = () => apiError(403, "WORKSPACE_SUSPENDED", "This workspace is suspended. Its Owner can sort this out with Folio.");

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
const SAFE = new Set(["GET", "HEAD"]);

/**
 * Active membership in an active workspace, or 404 (BR-TEN-023: hidden looks missing); 403 while the workspace is
 * suspended, except for those `whileSuspended` names. `tx` must carry the workspace's context, so RLS limits every read
 * to that workspace.
 */
export async function resolveActor(tx: Transaction, userId: string, workspaceId: string, whileSuspended?: SuspendedAccess): Promise<ActorContext> {
  const [row] = await tx
    .select({ membershipId: memberships.id, role: memberships.role, customRoleId: memberships.customRoleId, suspendedAt: workspaces.suspendedAt })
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
  if (row.suspendedAt && whileSuspended !== "MEMBER" && !(whileSuspended === "OWNER" && row.role === "OWNER")) throw workspaceSuspended();
  const actor: ActorContext = { workspaceId, userId, membershipId: row.membershipId, role: row.role as WorkspaceRole };
  if (row.role === "CUSTOM") actor.grants = await grantsOf(tx, workspaceId, row.customRoleId);
  if (whileSuspended) actor.whileSuspended = whileSuspended;
  return actor;
}

/**
 * Re-reads the actor inside a command's own transaction, after it has taken its locks, so a member demoted or
 * deactivated since the pipeline ran (in an earlier transaction) acts with their current rights only. Returns the
 * actor with the current role, or 404 when the membership or workspace is no longer active.
 */
export async function reconfirmActor(tx: Transaction, actor: ActorContext): Promise<ActorContext> {
  const current = await resolveActor(tx, actor.userId, actor.workspaceId, actor.whileSuspended);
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
 * authentication (401), an active membership (404), a workspace that is not suspended (403), the role permission (403), then, for a change, a workspace that is
 * not locked for payment (402). Runs before the controller, so a refused request never reaches it. Membership is re-read on every request, never cached.
 */
@Injectable()
export class WorkspacePipeline implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(RequestAuthentication) private readonly auth: RequestAuthentication,
    @Inject(Database) private readonly database: Database,
    @Inject(Entitlements) private readonly entitlements: Entitlements,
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
    const { userId } = await this.auth.authenticate(req);
    const id = workspaceId.toLowerCase();
    const changes = !SAFE.has(req.method) && !worksWhenLocked(context.getHandler());
    const { actor, locked } = await this.database.run({ workspaceId: id }, async (tx) => ({
      actor: await resolveActor(tx, userId, id, worksWhileSuspended(context.getHandler())),
      locked: changes && (await this.entitlements.isLocked(id)),
    }));
    describeRequest({ workspaceId: actor.workspaceId, membershipId: actor.membershipId });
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
