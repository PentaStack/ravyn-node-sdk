import { trace, ProxyTracerProvider } from '@opentelemetry/api';
import { NodeTracerProvider } from '@opentelemetry/sdk-trace-node';
import { createSdk } from '../../src/sdk';
import { resolveConfig } from '../../src/config/resolve-config';
import { InMemoryExporter } from '../../src/delivery/in-memory-exporter';
import { FakeClock } from '../support/fake-clock';
import { FixedRandomness } from '../support/fixed-randomness';
import { FakeProcessSignals } from '../support/fake-process-signals';
import { FakeProcessErrors } from '../support/fake-process-errors';
import { FakeProcessExit } from '../support/fake-process-exit';

describe('createSdk tracing wiring', () => {
  it('sets up a real TracerProvider during createSdk', async () => {
    const sdk = createSdk(resolveConfig({ dsn: 'https://k@i.io/1', service: 's', environment: 't' }), {
      clock: new FakeClock(0),
      exporter: new InMemoryExporter(),
      randomness: new FixedRandomness(1),
      signals: new FakeProcessSignals(),
      processErrors: new FakeProcessErrors(),
      processExit: new FakeProcessExit(),
    });

    const provider = trace.getTracerProvider();
    const delegate = provider instanceof ProxyTracerProvider ? provider.getDelegate() : provider;
    expect(delegate).toBeInstanceOf(NodeTracerProvider);

    await sdk.shutdown();
  });
});
