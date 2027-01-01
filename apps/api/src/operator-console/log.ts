import { randomUUID } from "node:crypto";
import { operatorAuditLogs } from "@folio/database/schema/operator-console";
import { HttpException, Inject, Injectable } from "@nestjs/common";
import { OperatorDatabase, currentRequestId, failureCode, type Transaction } from "../platform/public.js";
import type { Source } from "./http.js";

/** Who an entry names. Names and roles are stored as they are now. */
export interface LogActor {
  id: string | null;
  name: string;
  role: string | null;
}
export const SERVER_COMMAND: LogActor = { id: null, name: "Server command", role: null };
export const UNKNOWN_ACCOUNT: LogActor = { id: null, name: "Unknown account", role: null };

type Facts = Record<string, unknown>;

/** Everything the log can say was done: `<resource>.<what was done>`. A new kind of entry is added here first. */
export const operatorActions = [
  "access.deny",
  "announcement.archive",
  "announcement.create",
  "announcement.publish",
  "announcement.schedule",
  "announcement.update",
  "audit.export",
  "business.export",
  "business.reactivate",
  "business.suspend",
  "coupon.create",
  "coupon.disable",
  "coupon.enable",
  "coupon.export",
  "coupon.update",
  "delivery.export",
  "delivery.replay",
  "email.discard-draft",
  "email.publish",
  "email.restore-version",
  "email.save-draft",
  "email.send-test",
  "flag.add-target",
  "flag.create",
  "flag.remove-target",
  "flag.set-environment",
  "flag.set-global",
  "flag.set-rollout",
  "health.check",
  "invoice.email",
  "invoice.export",
  "invoice.retry",
  "job.cancel",
  "job.retry",
  "module.set-availability",
  "operator.accept-invitation",
  "operator.change-password",
  "operator.change-role",
  "operator.enrol",
  "operator.export",
  "operator.invite",
  "operator.lock",
  "operator.recover",
  "operator.request-reset",
  "operator.resend-invitation",
  "operator.reset-code",
  "operator.reset-password",
  "operator.restore",
  "operator.set-preferences",
  "operator.suspend",
  "operator.unlock",
  "operator.update",
  "overview.export",
  "payment.export",
  "payment.export-failed",
  "payment.refund",
  "plan.archive",
  "plan.create",
  "plan.discard-draft",
  "plan.export",
  "plan.publish",
  "plan.save-draft",
  "provider.configure",
  "provider.disable",
  "provider.enable",
  "provider.rotate-secret",
  "provider.test",
  "refund.export",
  "role.create",
  "role.delete",
  "role.update",
  "session.end",
  "session.revoke",
  "session.start",
  "settings.reset",
  "settings.test-email",
  "settings.update",
  "subscription.cancel",
  "subscription.change-plan",
  "subscription.export",
  "subscription.extend-trial",
  "subscription.keep",
  "subscription.pause",
  "subscription.remove-planned-change",
  "subscription.resume",
  "support-access.end",
  "support-access.request",
  "support-access.view",
  "support-access.withdraw",
  "ticket.note",
  "ticket.reply",
  "ticket.update",
  "user.disable",
  "user.enable",
  "user.end-session",
  "user.end-sessions",
  "user.export",
  "user.resend-verification",
  "user.unlock",
] as const;
/** The kinds of things an entry can be about. */
export const operatorResources = ["announcement", "business", "coupon", "delivery", "email", "flag", "invoice", "job", "module", "operator", "payment", "plan", "provider", "role", "session", "settings", "subscription", "support-access", "ticket", "user"] as const;
export interface LogEntry {
  actor: LogActor;
  source: Source;
  action: (typeof operatorActions)[number];
  resource?: { type: (typeof operatorResources)[number]; id: string; label: string };
  businessId?: string;
  reason?: string;
  before?: Facts;
  after?: Facts;
  details?: Facts;
}

const secretName = /password|secret|token|digest|hash|totp|credential/i;

/** A secret may only be said to have changed. A programming error here must never reach the table. */
function refuseSecrets(facts: Facts | undefined): void {
  for (const [name, value] of Object.entries(facts ?? {})) {
    if (secretName.test(name) && value !== "changed") throw new Error("A secret must not enter the operator log.");
    if (value && typeof value === "object" && !Array.isArray(value)) refuseSecrets(value as Facts);
  }
}

/**
 * Adds an entry in the caller's transaction (BR-OPS-007). The transaction may be the console's or, for a change that
 * another module makes, the application's: both roles may add entries and neither may change one.
 */
export async function writeLog(tx: Transaction, result: "SUCCESS" | "FAILURE" | "DENIED", entry: LogEntry) {
  for (const facts of [entry.before, entry.after, entry.details]) refuseSecrets(facts);
  await tx.insert(operatorAuditLogs).values({
    id: randomUUID(),
    operatorId: entry.actor.id,
    operatorName: entry.actor.name,
    operatorRole: entry.actor.role,
    action: entry.action,
    result,
    resourceType: entry.resource?.type ?? null,
    resourceId: entry.resource?.id ?? null,
    resourceLabel: entry.resource?.label ?? null,
    businessId: entry.businessId ?? null,
    reason: entry.reason ?? null,
    before: entry.before ?? null,
    after: entry.after ?? null,
    details: entry.details ?? null,
    ip: entry.source.ip,
    requestId: currentRequestId() ?? null,
  });
}

/** Entries of their own: for what was refused or failed, where there is no change to commit with. */
@Injectable()
export class OperatorLog {
  constructor(@Inject(OperatorDatabase) private readonly database: OperatorDatabase) {}

  refused(entry: LogEntry): Promise<void> {
    return this.database.run((tx) => writeLog(tx, "DENIED", entry));
  }

  /**
   * Runs a change that logs its own success in its transaction, and records it as denied when the caller may not do
   * it, or as failed when it breaks or does not fit.
   * The error passes on either way.
   */
  async attempt<T>(entry: LogEntry, change: () => Promise<T>): Promise<T> {
    try {
      return await change();
    } catch (error) {
      const errorCode = failureCode(error);
      const result = error instanceof HttpException && error.getStatus() === 403 ? "DENIED" : "FAILURE";
      const record = this.database.run((tx) => writeLog(tx, result, { ...entry, details: { ...entry.details, errorCode } }));
      // Without a database there is no place to write it, and the caller hears of the first failure.
      await record.catch((failure: unknown) => {
        if (!(failure instanceof HttpException)) throw failure;
      });
      throw error;
    }
  }
}
