import pino, { type DestinationStream, type Logger } from "pino";
import { currentContext } from "./request-context.js";

/** Fields a log line may carry: identifiers and short codes, never content (names, emails, tokens, bodies). */
export interface LogFields {
  eventId?: string | undefined;
  handler?: string | undefined;
  jobId?: string | undefined;
  workspaceId?: string | undefined;
  membershipId?: string | undefined;
  userId?: string | undefined;
  requestId?: string | undefined;
  errorCode?: string | undefined;
  /** The route's template, such as `/leads/:leadId`; never the address that was asked for. */
  route?: string | undefined;
  method?: string | undefined;
  status?: number | undefined;
  attempt?: number | undefined;
  count?: number | undefined;
  durationMs?: number | undefined;
}

const allowed: ReadonlySet<string> = new Set<keyof LogFields>([
  "eventId", "handler", "jobId", "workspaceId", "membershipId", "userId", "requestId", "errorCode", "route", "method", "status",
  "attempt", "count", "durationMs",
]);
/** IDs, codes, route templates. Anything longer or with other characters is not one of them. */
const short = /^[A-Za-z0-9_.:/*-]{1,200}$/;

/** The allowlist, applied to what a caller really passed: a field it should not have, or a text with content, is left out. */
function safe(fields: LogFields) {
  const context = currentContext();
  const all: Record<string, unknown> = {
    requestId: context?.requestId,
    userId: context?.userId,
    workspaceId: context?.workspaceId,
    membershipId: context?.membershipId,
    ...fields,
  };
  return Object.fromEntries(
    Object.entries(all).filter(
      ([name, value]) => allowed.has(name) && (typeof value === "number" || (typeof value === "string" && short.test(value))),
    ),
  );
}

let service = "api";
let logger: Logger;

/**
 * Where lines go: standard output, written in the background. When the reader stalls, lines beyond 1 MiB are dropped;
 * logging never holds up a request. Tests pass a stream of their own.
 */
export function logTo(destination: DestinationStream = pino.destination({ dest: 1, sync: false, maxLength: 1024 * 1024 })) {
  logger = pino(
    {
      base: undefined,
      level: process.env.NODE_ENV === "production" ? "info" : "debug",
      timestamp: pino.stdTimeFunctions.isoTime,
      formatters: { level: (level) => ({ level }) },
      // Read for every line: the name is set after the logger exists.
      mixin: () => ({ service }),
    },
    destination,
  );
}
logTo();

/** Names the process in every line: the API unless the worker says otherwise. */
export function nameService(name: "api" | "worker") {
  service = name;
}

/** One JSON line per event. `msg` is a fixed sentence in the code; whatever varies goes in the fields. */
export const log = {
  debug: (msg: string, fields: LogFields = {}) => logger.debug(safe(fields), msg),
  info: (msg: string, fields: LogFields = {}) => logger.info(safe(fields), msg),
  warn: (msg: string, fields: LogFields = {}) => logger.warn(safe(fields), msg),
  error: (msg: string, fields: LogFields = {}) => logger.error(safe(fields), msg),
};
