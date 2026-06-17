import { context, trace, isValidSpanId, isValidTraceId } from '@opentelemetry/api';

export class ContextAccessor {
  getSpanContext(): { traceId: string; spanId: string } | undefined {
    const spanContext = trace.getSpanContext(context.active());
    if (
      spanContext === undefined ||
      !isValidTraceId(spanContext.traceId) ||
      !isValidSpanId(spanContext.spanId)
    ) {
      return undefined;
    }
    return { traceId: spanContext.traceId, spanId: spanContext.spanId };
  }
}
