import { context, trace, TraceFlags } from '@opentelemetry/api';
import { ContextAccessor } from '../../src/tracing/context-accessor';
import { createSdk } from '../../src/sdk';
import { resolveConfig } from '../../src/config/resolve-config';
import { InMemoryExporter } from '../../src/delivery/in-memory-exporter';
import { FakeClock } from '../support/fake-clock';
import { FixedRandomness } from '../support/fixed-randomness';
import { FakeProcessSignals } from '../support/fake-process-signals';
import { FakeProcessErrors } from '../support/fake-process-errors';
import { FakeProcessExit } from '../support/fake-process-exit';

describe('createSdk context manager registration', () => {
  it('registers AsyncLocalStorageContextManager so context.with propagates the active span', async () => {
    const sdk = createSdk(resolveConfig({ dsn: 'https://k@i.io/1' }), {
      clock: new FakeClock(0),
      exporter: new InMemoryExporter(),
      randomness: new FixedRandomness(1),
      signals: new FakeProcessSignals(),
      processErrors: new FakeProcessErrors(),
      processExit: new FakeProcessExit(),
    });

    const spanContext = {
      traceId: 'c'.repeat(32),
      spanId: 'd'.repeat(16),
      traceFlags: TraceFlags.SAMPLED,
    };
    const seen = context.with(trace.setSpanContext(context.active(), spanContext), () =>
      new ContextAccessor().getSpanContext()
    );

    expect(seen).toEqual({ traceId: 'c'.repeat(32), spanId: 'd'.repeat(16) });

    await sdk.shutdown();
  });
});
