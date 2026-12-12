import { context, trace } from "@opentelemetry/api";
import type { ReadableSpan, SpanProcessor } from "@opentelemetry/sdk-trace";

const SHARE = 0.1;
const ERROR = 2;
const MAX_TRACES = 1_000;
const MAX_SPANS = 200;

/**
 * Passes on every trace with an error in it and a tenth of the others. Whether a trace has one is known only at its
 * end, so its spans wait here until the first span, which ends last, is done. Both the traces and their spans are
 * bounded; beyond that the oldest trace, or the surplus spans, are dropped.
 */
export class KeepErrors implements SpanProcessor {
  private readonly waiting = new Map<string, ReadableSpan[]>();

  constructor(
    private readonly next: SpanProcessor,
    private readonly share = SHARE,
  ) {}

  onStart() {}

  onEnd(span: ReadableSpan) {
    const { traceId } = span.spanContext();
    const spans = this.waiting.get(traceId) ?? [];
    const last = !span.parentSpanContext;
    if (last || spans.length < MAX_SPANS) spans.push(span);
    if (!last) {
      const [oldest] = this.waiting.keys();
      if (oldest !== undefined && !this.waiting.has(traceId) && this.waiting.size >= MAX_TRACES) this.waiting.delete(oldest);
      this.waiting.set(traceId, spans);
      return;
    }
    this.waiting.delete(traceId);
    const chosen = Number.parseInt(traceId.slice(-8), 16) / 2 ** 32 < this.share;
    if (chosen || spans.some((s) => s.status.code === ERROR)) for (const s of spans) this.next.onEnd(s);
  }

  forceFlush() {
    return this.next.forceFlush();
  }

  shutdown() {
    this.waiting.clear();
    return this.next.shutdown();
  }
}

/**
 * Sends traces to the collector in `OTEL_EXPORTER_OTLP_ENDPOINT`. Without that setting nothing is loaded and nothing is
 * recorded. An unreachable collector costs dropped spans, never a request. Returns a function that sends what is left.
 */
export async function startTracing(env: NodeJS.ProcessEnv, service: "api" | "worker"): Promise<() => Promise<void>> {
  if (!env.OTEL_EXPORTER_OTLP_ENDPOINT) return async () => {};
  const [{ TracerProvider, BatchSpanProcessor }, { OTLPTraceExporter }, { resourceFromAttributes }, { AsyncLocalStorageContextManager }] =
    await Promise.all([
      import("@opentelemetry/sdk-trace"),
      import("@opentelemetry/exporter-trace-otlp-http"),
      import("@opentelemetry/resources"),
      import("@opentelemetry/context-async-hooks"),
    ]);
  const provider = new TracerProvider({
    resource: resourceFromAttributes({ "service.name": `folio-${service}` }),
    spanProcessors: [new KeepErrors(new BatchSpanProcessor({ exporter: new OTLPTraceExporter({ timeoutMillis: 5_000 }) }))],
  });
  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
  trace.setGlobalTracerProvider(provider);
  return () => provider.shutdown().catch(() => {});
}
