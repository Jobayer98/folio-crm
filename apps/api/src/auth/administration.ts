import { authSessions as sessions, users } from "@folio/database/schema/auth";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { apiError, notFound, type Transaction } from "../platform/public.js";
import { requestVerificationMail } from "./identity-mail.js";
import { recordEvent } from "./security-events.js";

// What an operator may do to an account (BR-OPS-017). Each command runs in the caller's transaction, which also holds
// the caller's record of it. None of them reads or sets a password or an email address.

const wrongState = (message: string) => apiError(409, "INVALID_TRANSITION", message);
const now = sql`clock_timestamp()`;

/** Signing in, renewing a session and resetting a password take the same lock, so none of them passes a change unseen. */
async function lockAccount(tx: Transaction, userId: string) {
  const [account] = await tx
    .select({ verifiedAt: users.verifiedAt, disabledAt: users.disabledAt, lockedAt: users.lockedAt })
    .from(users)
    .where(eq(users.id, userId))
    .for("no key update");
  if (!account) throw notFound();
  return account;
}

/** Ends what is open and returns how many sessions that were. */
async function endOpen(tx: Transaction, userId: string, familyId?: string): Promise<number> {
  const ended = await tx
    .update(sessions)
    .set({ revokedAt: now })
    .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt), gt(sessions.expiresAt, now), familyId ? eq(sessions.familyId, familyId) : undefined));
  return ended.rowCount ?? 0;
}

/** Closes the account and ends its sessions. Memberships stay. Returns how many sessions ended. */
export async function disableAccount(tx: Transaction, userId: string, reason: string): Promise<number> {
  const account = await lockAccount(tx, userId);
  if (account.disabledAt) throw wrongState("This user is disabled already.");
  await tx.update(users).set({ disabledAt: now, disabledReason: reason }).where(eq(users.id, userId));
  await recordEvent(tx, userId, "DISABLED");
  return endOpen(tx, userId);
}

/** An account that was locked as well stays locked. */
export async function enableAccount(tx: Transaction, userId: string): Promise<void> {
  const account = await lockAccount(tx, userId);
  if (!account.disabledAt) throw wrongState("This user is not disabled.");
  await tx.update(users).set({ disabledAt: null, disabledReason: null }).where(eq(users.id, userId));
  await recordEvent(tx, userId, "ENABLED");
}

export async function unlockAccount(tx: Transaction, userId: string): Promise<void> {
  const account = await lockAccount(tx, userId);
  if (!account.lockedAt) throw wrongState("This user is not locked.");
  await tx.update(users).set({ lockedAt: null, failedCount: 0 }).where(eq(users.id, userId));
  await recordEvent(tx, userId, "UNLOCKED");
}

/** Returns how many sessions ended; without an open one nothing changes. */
export async function endAccountSessions(tx: Transaction, userId: string): Promise<number> {
  await lockAccount(tx, userId);
  const ended = await endOpen(tx, userId);
  if (ended) await recordEvent(tx, userId, "SESSIONS_ENDED");
  return ended;
}

/** `sessionId` is the session's family. False when it is over already; 404 when this account never had it. */
export async function endAccountSession(tx: Transaction, userId: string, sessionId: string): Promise<boolean> {
  await lockAccount(tx, userId);
  const [known] = await tx.select({ id: sessions.id }).from(sessions).where(and(eq(sessions.userId, userId), eq(sessions.familyId, sessionId))).limit(1);
  if (!known) throw notFound();
  if (!(await endOpen(tx, userId, sessionId))) return false;
  await recordEvent(tx, userId, "SESSION_ENDED");
  return true;
}

/** The worker makes the link and sends it. */
export async function resendVerification(tx: Transaction, userId: string): Promise<void> {
  const account = await lockAccount(tx, userId);
  if (account.disabledAt) throw wrongState("This user is disabled.");
  if (account.verifiedAt) throw wrongState("This user's email is verified already.");
  await requestVerificationMail(tx, userId);
}
