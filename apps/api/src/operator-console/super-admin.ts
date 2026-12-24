import { operatorRoles, operators } from "@folio/database/schema/operator-console";
import { registration } from "@folio/contracts/auth";
import { and, eq, ne, sql } from "drizzle-orm";
import { hashPassword } from "../auth/public.js";
import type { OperatorDatabase, Transaction } from "../platform/public.js";
import { adminOrigin } from "./http.js";
import { SERVER_COMMAND, writeLog } from "./log.js";
import { endSessions, endTokens, issueToken, secret } from "./sign-in.js";

export const SUPER_ADMIN = "Super Admin";

/** Refused input or state; the message is safe to print. */
export class CommandRefused extends Error {}

const source = { ip: null, device: null };

function read(field: "email" | "name", value: string): string {
  const parsed = registration.shape[field].safeParse(value);
  if (!parsed.success || (field === "name" && parsed.data.length > 80)) throw new CommandRefused(`Invalid ${field}.`);
  return parsed.data;
}

/** The role, locked: two commands at once follow each other. */
async function superAdminRole(tx: Transaction) {
  const [role] = await tx.select({ id: operatorRoles.id }).from(operatorRoles).where(and(eq(operatorRoles.name, SUPER_ADMIN), operatorRoles.builtIn)).for("update");
  if (!role) throw new CommandRefused("The built-in roles are missing. Run the migrations first.");
  return role.id;
}

/**
 * Invites the first Super Admin and returns the link, valid once for 72 hours (BR-OPS-001). Refuses while an active one
 * exists. Running it again before the invitation is accepted replaces the link, and another address replaces the person.
 */
export async function inviteFirstSuperAdmin(database: OperatorDatabase, input: { name: string; email: string }): Promise<string> {
  const email = read("email", input.email);
  const name = read("name", input.name);
  return database.run(async (tx) => {
    const roleId = await superAdminRole(tx);
    const [active] = await tx.select({ id: operators.id }).from(operators).where(and(eq(operators.roleId, roleId), eq(operators.status, "ACTIVE"))).limit(1);
    if (active) throw new CommandRefused("An active Super Admin exists already; nothing was changed.");
    const [same] = await tx.select().from(operators).where(eq(operators.email, email)).for("update");
    if (same && (same.status !== "INVITED" || same.roleId !== roleId)) throw new CommandRefused("This address belongs to another operator; nothing was changed.");
    const others = await tx.select({ id: operators.id }).from(operators).where(and(eq(operators.roleId, roleId), eq(operators.status, "INVITED"), ne(operators.email, email)));
    for (const other of others) await endTokens(tx, other.id, "INVITE");
    const [operator] = same
      ? await tx.update(operators).set({ name }).where(eq(operators.id, same.id)).returning({ id: operators.id })
      : await tx.insert(operators).values({ email, name, roleId }).returning({ id: operators.id });
    if (!operator) throw new CommandRefused("The invitation could not be stored.");
    const token = await issueToken(tx, operator.id, "INVITE");
    await writeLog(tx, "SUCCESS", { actor: SERVER_COMMAND, source, action: "operator.invite", resource: { type: "operator", id: operator.id, label: name }, after: { role: SUPER_ADMIN, status: "INVITED" } });
    return `${adminOrigin()}/accept-invitation#token=${token}`;
  });
}

/**
 * Lets a Super Admin back in when nobody else can: active again, unlocked, all sessions ended, and a reset link for a
 * new password (BR-OPS-001). Their authenticator is removed, so the next sign-in sets up a new one. Never gives the role
 * to somebody who does not have it.
 */
export async function recoverSuperAdmin(database: OperatorDatabase, input: { email: string; reason: string }): Promise<string> {
  const email = read("email", input.email);
  const reason = input.reason.trim();
  if (reason.length < 10 || reason.length > 500) throw new CommandRefused("Give a reason of 10 to 500 characters.");
  const unusable = await hashPassword(secret());
  return database.run(async (tx) => {
    const roleId = await superAdminRole(tx);
    const [operator] = await tx.select().from(operators).where(and(eq(operators.email, email), eq(operators.roleId, roleId))).for("update");
    if (!operator || operator.status === "INVITED") throw new CommandRefused("No Super Admin with this address has accepted an invitation; nothing was changed.");
    await tx
      .update(operators)
      .set({
        status: "ACTIVE", passwordHash: unusable, lockedAt: null, failedCount: 0, totpConfirmedAt: null, totpLastStep: null,
        totpKeyVersion: null, totpWrappedKey: null, totpNonce: null, totpCiphertext: null, version: sql`${operators.version} + 1`,
      })
      .where(eq(operators.id, operator.id));
    await endSessions(tx, operator.id);
    const token = await issueToken(tx, operator.id, "RESET");
    await writeLog(tx, "SUCCESS", {
      actor: SERVER_COMMAND, source, action: "operator.recover", reason, resource: { type: "operator", id: operator.id, label: operator.name },
      before: { status: operator.status, locked: operator.lockedAt !== null }, after: { status: "ACTIVE", locked: false, password: "changed", totp: "changed" },
    });
    return `${adminOrigin()}/reset-password#token=${token}`;
  });
}
