import { queryDuration } from "./metrics.js";
import { currentContext } from "./request-context.js";
import { pastSpan } from "./tracing.js";

/** Times every statement under the module whose work it is; what the statement says is not recorded. */
export function observeQuery(durationMs: number, failed: boolean) {
  queryDuration.observe({ module: currentContext()?.module ?? "platform" }, durationMs / 1000);
  pastSpan("db.query", durationMs, { "db.system.name": "postgresql", "folio.failed": failed });
}
