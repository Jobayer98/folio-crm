import "reflect-metadata";
import { readWorkerEnv } from "@folio/config/env";
import { Database, EventHandlers, JobQueues, OutboxRelay, RelayDatabase } from "../platform/public.js";
import { replayEvent } from "./replay.js";

const USAGE = `Usage:
  node apps/api/dist/operations/events-command.js list
  node apps/api/dist/operations/events-command.js replay <event-id> <handler>`;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Operator commands for events whose handler gave up, run on the server over SSH in the worker's container. `list`
 * shows them, oldest first; `replay` runs one again. Prints identifiers and codes only. Exit 0 on success, 1 when
 * nothing matches or the command fails, 2 on wrong usage.
 */
async function main([command, eventId, handler, ...rest]: string[]) {
  const replay = command === "replay" && uuid.test(eventId ?? "") && handler !== undefined && rest.length === 0;
  if (!replay && !(command === "list" && eventId === undefined)) {
    console.error(USAGE);
    return 2;
  }
  const database = new Database();
  const relayDatabase = new RelayDatabase();
  const queues = new JobQueues();
  try {
    readWorkerEnv(process.env);
    const relay = new OutboxRelay(relayDatabase, new EventHandlers(), queues);
    if (command === "list") {
      const failures = await relay.listFailures();
      for (const row of failures) {
        console.log([row.eventId, row.handler, row.workspaceId ?? "-", `${row.attempts} attempts`, row.lastErrorCode, row.failedAt.toISOString()].join("  "));
      }
      console.log(failures.length === 0 ? "No failed events." : `${failures.length} failed ${failures.length === 1 ? "event" : "events"}.`);
      return 0;
    }
    const result = await replayEvent({ database, relay, queues }, eventId as string, handler as string);
    console.log(
      {
        queued: "Queued. The worker runs it now; check `list` again in a few minutes.",
        deferred: "Recorded, but Redis is away. The worker queues it within about 5 minutes of Redis returning.",
        "not-found": "No failure is recorded for this event and handler; nothing was changed.",
      }[result.status],
    );
    return result.status === "not-found" ? 1 : 0;
  } catch (error) {
    console.error(error instanceof Error && /^[A-Z_]+ (must|is)/.test(error.message) ? error.message : "The command failed. Check the settings, PostgreSQL and Redis.");
    return 1;
  } finally {
    await Promise.all([database.onApplicationShutdown(), relayDatabase.onApplicationShutdown(), queues.onApplicationShutdown()]);
  }
}

process.exitCode = await main(process.argv.slice(2));
