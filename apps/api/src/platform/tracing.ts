import { HttpException } from "@nestjs/common";
import { SpanStatusCode, trace, type Attributes, type Span } from "@opentelemetry/api";

const tracer = trace.getTracer("folio");

/**
 * Runs work inside a span. Without a configured collector the calls do nothing. Attributes follow the log rules: fixed
 * words, route templates and identifiers; never an address with its query, SQL, or anything a person typed.
 */
export function inSpan<T>(name: string, attributes: Attributes, work: (span: Span) => Promise<T>): Promise<T> {
  return tracer.startActiveSpan(name, { attributes }, async (span) => {
    try {
      return await work(span);
    } catch (error) {
      // A refusal such as 404 is an answer, not a fault. No message: an error's text can carry data.
      if (!(error instanceof HttpException && error.getStatus() < 500)) span.setStatus({ code: SpanStatusCode.ERROR });
      throw error;
    } finally {
      span.end();
    }
  });
}

/** Records something that has just finished and took `durationMs`. */
export function pastSpan(name: string, durationMs: number, attributes: Attributes = {}) {
  const end = Date.now();
  tracer.startSpan(name, { startTime: end - durationMs, attributes }).end(end);
}

export { SpanStatusCode, tracer };
