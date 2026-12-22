import { normalizePhone } from "@folio/contracts/customers";
import type { Response } from "express";
import { apiError, notFound, type RateLimiter, type Transaction } from "../platform/public.js";
import { assertActiveMember, isDelegated, memberScope, resolveActor, workspaceSettings, type ActorContext, type Caller } from "../tenancy/public.js";

// Rules that companies and contacts share (Customers BR-CUS-013, BR-CUS-015).

export const forbidden = (message = "You do not have permission to do this.") => apiError(403, "FORBIDDEN", message);

/** The audit actor for a member's change. */
export const member = (caller: ActorContext) =>
  ({ type: "MEMBER", workspaceId: caller.workspaceId, membershipId: caller.membershipId }) as const;

const escapeLike = (q: string) => q.replace(/[\\%_]/g, (c) => `\\${c}`);
/** Starts with `q`, with `%`, `_` and `\` matched literally (duplicate company names). */
export const prefixPattern = (q: string) => `${escapeLike(q)}%`;

/**
 * Every duplicate-hint operation, in Customers and Leads, shares one limit of 60 calls per minute per member. It fails
 * closed (503) without Redis, because unlimited hints would allow probing for records.
 */
export async function limitDuplicateHints(limiter: RateLimiter, res: Response, actor: ActorContext) {
  await limiter.limit(res, {
    name: "duplicate-hints",
    key: `duplicate-hints:${actor.workspaceId}:${actor.membershipId}`,
    max: 60,
    windowSeconds: 60,
    failClosed: true,
  });
}

/**
 * A typed phone as it would be stored (BR-CUS-013), for matching only: null when it cannot be read yet, because
 * duplicate hints run while typing and must not fail on partial input.
 */
export async function hintPhone(tx: Transaction, workspaceId: string, input: string | undefined, region: string | undefined) {
  if (input === undefined) return null;
  const fallback =
    region ?? (input.trim().startsWith("+") ? null : (await workspaceSettings(tx, workspaceId)).defaultPhoneRegion);
  const result = normalizePhone(input, fallback);
  return result.ok ? result.e164 : null;
}

/**
 * Re-reads the caller under this transaction, so a member demoted since the pipeline ran acts with current rights. A
 * delegated principal was re-read by whoever opened this unit of work.
 */
export async function currentCaller<C extends Caller>(tx: Transaction, actor: C): Promise<C | ActorContext> {
  if (isDelegated(actor)) return actor;
  const current = await resolveActor(tx, actor.userId, actor.workspaceId);
  if (current.membershipId !== actor.membershipId) throw notFound();
  return current;
}

/**
 * BR-CUS-015: who may own a record the caller creates or reassigns, by the members the caller's reassign permission
 * reaches. `null` unassigns (only who reaches everyone). Nobody assigns an unassigned record to themselves. Without the
 * permission the caller only names themselves; otherwise members in that scope (403 otherwise); every chosen member
 * must be active (400). A delegated principal leaves the record unassigned: no permission that chooses an owner here is
 * delegable (BR-INT-014).
 */
export async function chooseOwner(
  tx: Transaction,
  caller: Caller,
  owner: string | null,
  wasUnassigned: boolean,
  noun: "company" | "contact",
) {
  if (isDelegated(caller)) {
    if (owner !== null) throw forbidden(`An API key can't choose the owner of a ${noun}.`);
    return null;
  }
  const people = await memberScope(tx, caller, noun === "company" ? "companies.reassign" : "contacts.reassign");
  if (owner === null) {
    if (!people.all) throw forbidden(`Only Owners and Admins can leave a ${noun} unassigned.`);
    return null;
  }
  if (owner === caller.membershipId) {
    if (wasUnassigned) throw forbidden(`You can't assign an unassigned ${noun} to yourself. Ask another Owner or Admin.`);
    return owner;
  }
  if (people.none || people.onlySelf) throw forbidden(`You can only create ${noun === "company" ? "companies" : "contacts"} that you own.`);
  await assertActiveMember(tx, caller, owner, { within: people });
  return owner;
}

/**
 * BR-CUS-013: E.164 or null; `undefined` when the input is absent. A number without a leading + is read in the
 * region chosen in the input, else the workspace's default phone region; otherwise it is rejected (400).
 */
export async function storedPhone(
  tx: Transaction,
  workspaceId: string,
  input: string | null | undefined,
  region: string | undefined,
) {
  if (input === undefined) return undefined;
  const fallback = region ?? (input?.trim().startsWith("+") ? null : (await workspaceSettings(tx, workspaceId)).defaultPhoneRegion);
  const result = normalizePhone(input, fallback);
  if (!result.ok) throw apiError(400, "INVALID_INPUT", "Check the details and try again.", { phone: result.message });
  return result.e164;
}

/** The SQLSTATE and constraint of a database error, through the driver's and ORM's wrapping. */
export function databaseError(error: unknown): { code?: string; constraint?: string } {
  for (let current = error; current && typeof current === "object"; current = (current as { cause?: unknown }).cause) {
    const { code, constraint } = current as { code?: unknown; constraint?: unknown };
    if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) {
      return { code, ...(typeof constraint === "string" ? { constraint } : {}) };
    }
  }
  return {};
}
