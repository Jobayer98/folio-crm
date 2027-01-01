import type { OperatorPermission } from "@folio/contracts/operator-console";
import { inNetworks } from "@folio/contracts/platform-settings";
import { type CanActivate, type ExecutionContext, Inject, Injectable, SetMetadata, UseGuards, applyDecorators } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { ApiExtension, ApiHeader, ApiSecurity } from "@nestjs/swagger";
import type { Request, Response } from "express";
import { PlatformSettings, RateLimiter, apiError, clientAddress, errors, isPortal, log } from "../platform/public.js";
import { isUnattended, proof, sessionToken, sourceOf } from "./http.js";
import { OperatorLog } from "./log.js";
import { SignIn, type OperatorContext } from "./sign-in.js";

/** Who may call an operation: anyone who reached the console, any signed-in operator, or the holders of a permission. */
export type Requirement = "none" | "signed-in" | OperatorPermission;

export const REQUIREMENT = "folio:operator-requirement";
const READS_PER_MINUTE = 300;
const CHANGES_PER_MINUTE = 60;

const operatorOf = new WeakMap<Request, OperatorContext>();

/** The operator the guard verified for this request. */
export function currentOperator(req: Request): OperatorContext {
  const operator = operatorOf.get(req);
  if (!operator) throw new Error("This operation needs a signed-in operator.");
  return operator;
}

/**
 * The checks before every operation, in this order (BR-OPS-005): the console's own port, an allowed network, the
 * browser's proof for a change, the session with its code confirmed, an active operator, then the permission. An operation that does not say
 * what it needs is refused.
 */
@Injectable()
export class OperatorGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(SignIn) private readonly signIn: SignIn,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
    @Inject(OperatorLog) private readonly log: OperatorLog,
    @Inject(PlatformSettings) private readonly settings: PlatformSettings,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const http = context.switchToHttp();
    const req = http.getRequest<Request>();
    const res = http.getResponse<Response>();
    if (!isPortal(req)) throw apiError(404, "NOT_FOUND", "Not found.");
    const requirement = this.reflector.get<Requirement | undefined>(REQUIREMENT, context.getHandler());
    if (!requirement) throw new Error("An operator operation must name what it requires.");
    const { allowedNetworks } = await this.settings.read("security");
    if (!inNetworks(allowedNetworks, clientAddress(req))) {
      log.warn("The operator console was asked for from a network that is not allowed.", { errorCode: "NETWORK_NOT_ALLOWED", method: req.method });
      throw apiError(403, "NETWORK_NOT_ALLOWED", "The platform admin cannot be used from this network.");
    }
    const change = req.method !== "GET";
    if (change) proof.assert(req);
    if (requirement === "none") return true;

    const operator = await this.signIn.current(sessionToken(req), { unattended: isUnattended(req) });
    operatorOf.set(req, operator);
    await this.limiter.limit(res, {
      name: change ? "operator-change" : "operator-read",
      key: `operator:${change ? "change" : "read"}:${operator.id}`,
      max: change ? CHANGES_PER_MINUTE : READS_PER_MINUTE,
      windowSeconds: 60,
      failClosed: false,
    });
    if (requirement !== "signed-in" && !operator.permissions.has(requirement)) {
      await this.log.refused({ actor: operator, source: sourceOf(req), action: "access.deny", details: { permission: requirement, operation: context.getHandler().name } });
      throw apiError(403, "OPERATOR_FORBIDDEN", "Your role does not allow this.", { permission: requirement });
    }
    return true;
  }
}

/** Puts an operation behind the guard and says in the contract what it requires. */
export const Requires = (requirement: Requirement, method: "read" | "change") => {
  const security: Record<string, string[]> = {};
  if (method === "change") security.operatorCsrfCookie = [];
  if (requirement !== "none") security.operatorCookie = [];
  return applyDecorators(
    SetMetadata(REQUIREMENT, requirement),
    UseGuards(OperatorGuard),
    ApiExtension("x-operator-permission", requirement),
    ...(Object.keys(security).length ? [ApiSecurity(security)] : []),
    ...(method === "change"
      ? [
          ApiHeader({ name: "Origin", required: true, description: "Configured console origin." }),
          ApiHeader({ name: "X-CSRF-Token", required: true, description: "Token returned by GET /operator/csrf." }),
          errors(413),
        ]
      : []),
    errors(400, 401, 403, 404, 429, 503),
  );
};
