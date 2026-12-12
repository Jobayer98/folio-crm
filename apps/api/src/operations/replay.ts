import { append } from "../audit/public.js";
import { clearFailure, failureCode, log, type Database, type EventJob, type JobQueues, type OutboxRelay } from "../platform/public.js";

/** `deferred`: the failure is cleared, but the queue was away, so reconciliation queues the event within minutes. */
export type ReplayResult = { status: "queued" | "deferred" | "not-found" };

/**
 * Runs a failed event's handler again: removes its failure record and queues a fresh job, and records the replay in the
 * workspace's audit log as a system action. An Identity event has no workspace, so its replay is only logged. If the
 * job cannot be queued, reconciliation finds the event without a result and queues it. Operator command only, never HTTP.
 */
export async function replayEvent(
  services: { database: Database; relay: OutboxRelay; queues: JobQueues },
  eventId: string,
  handler: string,
): Promise<ReplayResult> {
  const failure = await services.relay.findFailure(eventId, handler);
  if (!failure) return { status: "not-found" };
  const job: EventJob = failure;
  const cleared = await services.database.run(
    job.workspaceId === null ? { eventId } : { workspaceId: job.workspaceId },
    async (tx) => {
      // Two replays at once: the second finds no row and does nothing.
      if (!(await clearFailure(tx, eventId, handler))) return false;
      if (job.workspaceId !== null) {
        await append(tx, { type: "SYSTEM", workspaceId: job.workspaceId }, { action: "event.replayed", entityType: "event", entityId: eventId, changes: { handler } });
      }
      return true;
    },
  );
  if (!cleared) return { status: "not-found" };
  log.info("Failed event replayed by an operator.", { eventId, handler, workspaceId: job.workspaceId ?? undefined });
  try {
    await services.queues.restoreEvent(job);
    return { status: "queued" };
  } catch (error) {
    log.warn("The replayed event could not be queued; reconciliation will queue it.", { eventId, handler, errorCode: failureCode(error) });
    return { status: "deferred" };
  }
}
