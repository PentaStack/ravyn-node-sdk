import { SpanKind, SpanStatusCode, TraceFlags, HrTime, SpanContext, Attributes } from '@opentelemetry/api';
import { ReadableSpan } from '@opentelemetry/sdk-trace-base';
import { emptyResource } from '@opentelemetry/resources';

interface SpanOverrides {
  traceId?: string;
  spanId?: string;
  name?: string;
  startTime?: HrTime;
  endTime?: HrTime;
  parentSpanContext?: SpanContext;
  attributes?: Attributes;
  status?: { code: number; message?: string };
}

export function makeReadableSpan(overrides: SpanOverrides = {}): ReadableSpan {
  const traceId = overrides.traceId ?? '0'.repeat(32);
  const spanId = overrides.spanId ?? '0'.repeat(16);
  const startTime: HrTime = overrides.startTime ?? [0, 0];
  const endTime: HrTime = overrides.endTime ?? [0, 0];
  const durationNs = (endTime[0] - startTime[0]) * 1_000_000_000 + (endTime[1] - startTime[1]);
  const duration: HrTime = [Math.floor(durationNs / 1_000_000_000), durationNs % 1_000_000_000];

  const span: ReadableSpan = {
    name: overrides.name ?? 'test-span',
    kind: SpanKind.INTERNAL,
    spanContext: () => ({
      traceId,
      spanId,
      traceFlags: TraceFlags.SAMPLED,
    }),
    parentSpanContext: overrides.parentSpanContext,
    startTime,
    endTime,
    status: {
      code: overrides.status?.code ?? SpanStatusCode.UNSET,
      message: overrides.status?.message,
    },
    attributes: overrides.attributes ?? {},
    links: [],
    events: [],
    duration,
    ended: true,
    resource: emptyResource(),
    instrumentationScope: { name: 'test' },
    droppedAttributesCount: 0,
    droppedEventsCount: 0,
    droppedLinksCount: 0,
  };

  return span;
}
