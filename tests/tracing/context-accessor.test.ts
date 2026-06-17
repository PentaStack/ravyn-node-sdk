import { context, trace, TraceFlags } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import { ContextAccessor } from '../../src/tracing/context-accessor';

beforeAll(() => {
  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
});

describe('ContextAccessor.getSpanContext', () => {
  const accessor = new ContextAccessor();

  it('returns traceId/spanId inside an active span context', () => {
    const spanContext = {
      traceId: 'a'.repeat(32),
      spanId: 'b'.repeat(16),
      traceFlags: TraceFlags.SAMPLED,
    };

    const active = context.with(trace.setSpanContext(context.active(), spanContext), () =>
      accessor.getSpanContext()
    );

    expect(active).toEqual({ traceId: 'a'.repeat(32), spanId: 'b'.repeat(16) });
  });

  it('returns undefined outside any span context', () => {
    expect(accessor.getSpanContext()).toBeUndefined();
  });

  it('returns undefined when the active span context has an all-zero traceId', () => {
    const spanContext = {
      traceId: '0'.repeat(32),
      spanId: 'b'.repeat(16),
      traceFlags: TraceFlags.SAMPLED,
    };

    const result = context.with(trace.setSpanContext(context.active(), spanContext), () =>
      accessor.getSpanContext()
    );

    expect(result).toBeUndefined();
  });
});
