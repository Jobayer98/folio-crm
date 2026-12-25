import { performance } from "node:perf_hooks";
import { Catch, HttpException, type ArgumentsHost, type ExceptionFilter, type LoggerService } from "@nestjs/common";
import type { RequestHandler, Response } from "express";
import { failureCode } from "./failure.js";
import { log } from "./log.js";
import { authFailures, httpDuration, httpRequests } from "./metrics.js";
import { currentContext, describeRequest, errorReference, inContext } from "./request-context.js";
import { SpanStatusCode, tracer } from "./tracing.js";
import { countRequest } from "./traffic.js";
import { context as traceContext, trace } from "@opentelemetry/api";

/** Commands whose refusal says something about attacks. Reading one's own session without one is ordinary. */
const credentialRoutes = new Set(["login", "verify", "reset-password", "forgot-password", "register"].map((name) => `/api/v1/auth/${name}`));

/**
 * One log line, one count, one duration and one span per request, under its route's template. Runs right after the
 * request ID is assigned. Health probes are measured but not logged, because they repeat every few seconds.
 */
export const observeRequests: RequestHandler = (req, res, next) => {
  const started = performance.now();
  const context = currentContext();
  const span = tracer.startSpan(req.method, { attributes: { "http.request.method": req.method, "folio.request_id": context?.requestId } });
  // "close" comes once, after the answer or when the client left before it.
  res.once("close", () => {
    const durationMs = Math.round(performance.now() - started);
    const route = typeof req.route?.path === "string" ? req.route.path : "unmatched";
    const { statusCode: status } = res;
    const aborted = !res.writableFinished;
    const labels = { route, method: req.method, status_class: aborted ? "aborted" : `${Math.floor(status / 100)}xx` };
    httpRequests.inc(labels);
    httpDuration.observe(labels, durationMs / 1000);
    if (!aborted) countRequest(route, status, durationMs);
    const errorCode = aborted ? "CLIENT_CLOSED" : context?.errorCode;
    if (credentialRoutes.has(route) && status >= 400 && status < 500 && status !== 429) {
      authFailures.inc({ reason: (errorCode ?? "refused").toLowerCase() });
    }
    span.updateName(`${req.method} ${route}`);
    span.setAttributes({ "http.route": route, "http.response.status_code": status });
    if (status >= 500) span.setStatus({ code: SpanStatusCode.ERROR });
    span.end();
    if (route.startsWith("/api/v1/health/") && status < 500) return;
    inContext(context, () =>
      log[status >= 500 && !aborted ? "error" : "info"]("Request answered.", { route, method: req.method, status, durationMs, errorCode }),
    );
  });
  traceContext.with(trace.setSpan(traceContext.active(), span), next);
};

/**
 * Turns what a controller threw into the answer. Expected errors pass as they are; anything else is a defect: it is
 * logged by its code only, and the caller gets the standard envelope with the request ID and nothing about the cause.
 */
@Catch()
export class ErrorResponses implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost) {
    const http = host.switchToHttp();
    const res = http.getResponse<Response>();
    const expected = error instanceof HttpException;
    const body = expected ? error.getResponse() : undefined;
    const enveloped = typeof body === "object" && "error" in body && typeof body.error === "object";
    const answered = enveloped ? (body.error as { code?: unknown }).code : undefined;
    const errorCode = typeof answered === "string" ? answered : failureCode(error);
    describeRequest({ errorCode });
    if (!expected) {
      log.error("Unexpected error in a request.", { errorCode });
      // A developer needs the stack; elsewhere it could carry data into the logs.
      if (process.env.NODE_ENV === "development") console.error(error);
    } else if (error.getStatus() >= 500) {
      log.error("A request could not be served.", { errorCode: failureCode(error) });
    }
    if (res.headersSent) {
      res.destroy();
      return;
    }
    const status = expected ? error.getStatus() : 500;
    res.status(status).json(
      enveloped
        ? body
        : {
            error: {
              code: status === 404 ? "NOT_FOUND" : status < 500 ? "INVALID_INPUT" : "INTERNAL_ERROR",
              message: status === 404 ? "Not found." : status < 500 ? "Invalid request." : "Something went wrong. Please try again.",
              requestId: errorReference(),
            },
          },
    );
  }
}

/** The framework's own messages in the same format: warnings and errors by code, without their text. */
export const frameworkLog: LoggerService = {
  log: () => {},
  debug: () => {},
  verbose: () => {},
  warn: () => log.warn("Framework warning."),
  error: (error: unknown) => {
    log.error("Framework error.", { errorCode: failureCode(error) });
    if (process.env.NODE_ENV === "development") console.error(error);
  },
};

