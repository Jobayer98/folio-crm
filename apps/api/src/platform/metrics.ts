import { createServer, type Server, type ServerResponse } from "node:http";
import { Counter, Gauge, Histogram, Registry } from "@prometheus-io/client";

/** This process's metrics. Labels are short fixed words: never an ID, an address or text someone typed. */
export const metrics = new Registry();

/** Says which process the numbers come from. */
export function nameMetrics(service: "api" | "worker") {
  metrics.setDefaultLabels({ service });
}

const options = { registers: [metrics] };
// Finer around the 300 ms target, so the 95th percentile is readable there.
const requestBuckets = [0.01, 0.025, 0.05, 0.1, 0.2, 0.3, 0.5, 1, 2.5, 5, 15];

export const httpRequests = new Counter({ ...options, name: "folio_http_requests_total", help: "Answered HTTP requests", labelNames: ["route", "method", "status_class"] });
export const httpDuration = new Histogram({ ...options, name: "folio_http_request_duration_seconds", help: "Time to answer an HTTP request", labelNames: ["route", "method", "status_class"], buckets: requestBuckets });
export const queryDuration = new Histogram({ ...options, name: "folio_db_query_duration_seconds", help: "Time of one PostgreSQL statement", labelNames: ["module"], buckets: [0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 5, 15] });
export const limitRejections = new Counter({ ...options, name: "folio_rate_limit_rejections_total", help: "Requests refused by a rate limit", labelNames: ["limit"] });
export const authFailures = new Counter({ ...options, name: "folio_auth_failures_total", help: "Refused sign-in, verification, reset and session commands", labelNames: ["reason"] });
export const handlerFailures = new Counter({ ...options, name: "folio_handler_failures_total", help: "Events a handler gave up on; each needs a replay", labelNames: ["handler"] });
export const erasureFailures = new Counter({ ...options, name: "folio_workspace_erasure_failures_total", help: "Runs of a workspace's erasure that failed after its first attempts were used up" });
export const reminderLag = new Histogram({ ...options, name: "folio_reminder_send_lag_seconds", help: "From the time a reminder was set for to its sending", buckets: [5, 15, 30, 60, 120, 300, 600, 1800, 3600, 14400] });
export const mailFailures = new Counter({ ...options, name: "folio_email_send_failures_total", help: "Emails the provider did not take, per attempt", labelNames: ["purpose"] });

/**
 * A value read at scrape time. `read` sets the gauge; when it fails the gauge has no value, so an alert sees that it is
 * missing instead of an old number.
 */
export function gauge<L extends string>(name: string, help: string, labelNames: L[], read: (gauge: Gauge<L>) => Promise<void> | void) {
  metrics.removeSingleMetric(name);
  new Gauge({
    ...options,
    name,
    help,
    labelNames,
    async collect() {
      this.reset();
      // `reset` leaves a gauge without labels at zero, which would read as a real answer.
      if (labelNames.length === 0) this.remove();
      try {
        await read(this as Gauge<L>);
      } catch {
        this.reset();
        if (labelNames.length === 0) this.remove();
      }
    },
  });
}

/** Takes a gauge out, when what it reads is about to close. */
export const dropGauge = (name: string) => metrics.removeSingleMetric(name);

/**
 * Serves `/metrics` on a port of its own, which the public proxy does not know. Failing to open it must not stop the
 * service: it is reported, and the missing scrape raises the alert.
 */
export async function serveMetrics(host: string, port: number, failed: (error: unknown) => void): Promise<Server | undefined> {
  const server = createServer((req, res) => {
    void answerMetrics(req.method === "GET" && req.url === "/metrics", res);
  });
  return new Promise((resolve) => {
    server.once("error", (error) => {
      failed(error);
      resolve(undefined);
    });
    server.listen(port, host, () => resolve(server));
  });
}

/** Answers a scrape, or 404 for anything else. */
export async function answerMetrics(known: boolean, res: ServerResponse) {
  if (!known) {
    res.writeHead(404).end();
    return;
  }
  const body = await metrics.metrics();
  res.writeHead(200, { "Content-Type": metrics.contentType, "Cache-Control": "no-store" }).end(body);
}
