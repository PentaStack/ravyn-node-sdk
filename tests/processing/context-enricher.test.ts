import { ContextEnricher } from '../../src/processing/context-enricher';
import { ContextAccessor } from '../../src/tracing/context-accessor';
import { TelemetryEvent } from '../../src/model/telemetry-event';

const noSpan: ContextAccessor = { getSpanContext: () => undefined };
const withSpan: ContextAccessor = {
  getSpanContext: () => ({ traceId: 'a'.repeat(32), spanId: 'b'.repeat(16) }),
};

function inputEvent(): TelemetryEvent {
  return {
    kind: 'log',
    timestamp: 42,
    context: { service: 'from-source', environment: 'from-source' },
  };
}

it('stamps service/environment from config and preserves the other event fields', () => {
  const enricher = new ContextEnricher(noSpan, 'checkout', 'prod', undefined);

  const result = enricher.process(inputEvent());

  expect(result).not.toBeNull();
  expect(result.kind).toBe('log');
  expect(result.timestamp).toBe(42);
  expect(result.context).toEqual({ service: 'checkout', environment: 'prod' });
});

it('includes release when configured', () => {
  const enricher = new ContextEnricher(noSpan, 'checkout', 'prod', '1.2.3');

  const result = enricher.process(inputEvent());

  expect(result.context).toEqual({ service: 'checkout', environment: 'prod', release: '1.2.3' });
});

it('omits release entirely when undefined (the key is absent, not set to undefined)', () => {
  const enricher = new ContextEnricher(noSpan, 'checkout', 'prod', undefined);

  const result = enricher.process(inputEvent());

  expect('release' in result.context).toBe(false);
});

it('omits traceId and spanId entirely when no span context is active', () => {
  const enricher = new ContextEnricher(noSpan, 'checkout', 'prod', undefined);

  const result = enricher.process(inputEvent());

  expect('traceId' in result.context).toBe(false);
  expect('spanId' in result.context).toBe(false);
});

it('overrides a conflicting input context with config and discards stale fields', () => {
  const stale: TelemetryEvent = {
    kind: 'log',
    timestamp: 7,
    context: { service: 'from-source', environment: 'from-source', traceId: 'stale'.padEnd(32, '0') },
  };
  const enricher = new ContextEnricher(noSpan, 'checkout', 'prod', undefined);

  const result = enricher.process(stale);

  expect(result.context).toEqual({ service: 'checkout', environment: 'prod' });
  expect('traceId' in result.context).toBe(false);
});

it('stamps traceId/spanId when the accessor returns a span context', () => {
  const enricher = new ContextEnricher(withSpan, 'checkout', 'prod', undefined);

  const result = enricher.process(inputEvent());

  expect(result.context).toEqual({
    service: 'checkout',
    environment: 'prod',
    traceId: 'a'.repeat(32),
    spanId: 'b'.repeat(16),
  });
});

it('returns a new frozen event with a frozen context', () => {
  const enricher = new ContextEnricher(withSpan, 'checkout', 'prod', '1.2.3');
  const input = inputEvent();

  const result = enricher.process(input);

  expect(result).not.toBe(input);
  expect(Object.isFrozen(result)).toBe(true);
  expect(Object.isFrozen(result.context)).toBe(true);
});
