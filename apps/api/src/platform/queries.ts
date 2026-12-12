import type { DatabaseObservers } from "@folio/database";
import { log } from "./log.js";
import { queryDuration } from "./metrics.js";
import { currentContext } from "./request-context.js";
import { pastSpan } from "./tracing.js";

/** Times every statement under the module whose work it is; what the statement says is not recorded. */
function query(durationMs: number, failed: boolean) {
  queryDuration.observe({ module: currentContext()?.module ?? "platform" }, durationMs / 1000);
  pastSpan("db.query", durationMs, { "db.system.name": "postgresql", "folio.failed": failed });
}

/** What both pools report. */
export const observers: DatabaseObservers = { query, connectionLost: () => log.warn("PostgreSQL connection lost.") };
