/** Fields a log line may carry: identifiers and short codes, never content (names, emails, tokens, bodies). */
export interface LogFields {
  eventId?: string | undefined;
  handler?: string | undefined;
  jobId?: string | undefined;
  workspaceId?: string | undefined;
  requestId?: string | undefined;
  errorCode?: string | undefined;
  attempt?: number | undefined;
  count?: number | undefined;
  durationMs?: number | undefined;
}

function write(level: "info" | "warn" | "error", msg: string, fields: LogFields) {
  const line = JSON.stringify({ time: new Date().toISOString(), level, msg, ...fields });
  if (level === "error") console.error(line);
  else console.log(line);
}

/** One JSON line per event on standard output (errors on standard error). */
export const log = {
  info: (msg: string, fields: LogFields = {}) => write("info", msg, fields),
  warn: (msg: string, fields: LogFields = {}) => write("warn", msg, fields),
  error: (msg: string, fields: LogFields = {}) => write("error", msg, fields),
};
