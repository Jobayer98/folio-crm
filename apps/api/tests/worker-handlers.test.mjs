import assert from "node:assert/strict";
import { test } from "node:test";
import { createApp } from "../dist/app.js";
import { EventHandlers, Jobs, Participants } from "../dist/platform/public.js";
import { startWorker } from "../dist/worker.js";
import { startStack } from "./stack.mjs";

/** Every registration by kind, as `kind/name`, read from the registry the process built at start-up. */
const registered = (participants) =>
  [...participants.registrations.entries()].flatMap(([kind, list]) => list.map((registration) => `${kind}/${registration.name}`)).sort();

// The worker runs the jobs, event handlers, purges and erasure participants that modules register. A module the
// worker does not load has its work queued and never done, so the worker must register everything the API does.
test("the worker registers every job, event handler and participant the API registers", async (t) => {
  process.env.WORKER_HEALTH_PORT = "0";
  const { cleanup } = await startStack(t, "folio_worker_handlers_test");
  const app = await createApp();
  await app.init();
  cleanup.push(() => app.close());
  const worker = await startWorker({ relayIntervalMs: 3_600_000, reconcileIntervalMs: 3_600_000 });
  cleanup.push(() => worker.close());

  const names = (handlers) => handlers.all().map((handler) => handler.name).sort();
  const missing = (api, inWorker) => api.filter((name) => !inWorker.includes(name));

  assert.deepEqual(missing(names(app.get(EventHandlers)), names(worker.get(EventHandlers))), [], "event handlers");
  for (const map of ["handlers", "tasks", "crons"]) {
    assert.deepEqual(missing([...app.get(Jobs)[map].keys()].sort(), [...worker.get(Jobs)[map].keys()].sort()), [], `jobs: ${map}`);
  }
  assert.deepEqual(missing(registered(app.get(Participants)), registered(worker.get(Participants))), [], "participants");
});
