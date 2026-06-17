import { SpanContext, TraceFlags } from '@opentelemetry/api';
import { Randomness } from '../foundation/randomness';

export function createRequestSpanContext(randomness: Randomness): SpanContext {
  return {
    traceId: randomness.bytes(16).toString('hex'),
    spanId: randomness.bytes(8).toString('hex'),
    traceFlags: TraceFlags.SAMPLED,
  };
}
