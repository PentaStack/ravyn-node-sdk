import { resolveConfig } from '../../src/config/resolve-config';
import { InMemoryExporter } from '../../src/delivery/in-memory-exporter';
import { createSdk } from '../../src/sdk';
import { FakeClock } from '../support/fake-clock';
import { FakeProcessSignals } from '../support/fake-process-signals';
import { decodePayload } from '../support/decode-payload';

describe('graceful shutdown on signal', () => {
  let originalConsoleLog: typeof console.log;

  beforeEach(() => {
    originalConsoleLog = console.log;
  });

  afterEach(() => {
    console.log = originalConsoleLog;
    jest.restoreAllMocks();
  });

  it('drains queued events on SIGTERM, restores console, and uses no real process handlers', async () => {
    const exporter = new InMemoryExporter();
    const signals = new FakeProcessSignals();
    const realSigtermBefore = process.listenerCount('SIGTERM');
    const config = resolveConfig({
      dsn: 'https://key@ingest.pentastack.io/1',
      service: 'checkout',
      environment: 'test',
      transport: { shutdownTimeoutMs: 1000 },
    });
    const sdk = createSdk(config, { clock: new FakeClock(1000), exporter, signals });
    const patchedConsoleLog = console.log;

    console.log('one');
    console.log('two');
    expect(exporter.payloads).toHaveLength(0);

    signals.trigger('SIGTERM');
    await sdk.shutdown();

    expect(exporter.payloads).toHaveLength(1);
    const payload = exporter.payloads[0];
    if (payload === undefined) {
      throw new Error('expected a stored payload');
    }
    const decoded = await decodePayload(payload);
    expect(decoded).toEqual({
      sentAt: 1000,
      sdk: { name: expect.any(String), version: expect.any(String) },
      events: [
        {
          kind: 'log',
          source: 'console',
          level: 'info',
          timestamp: 1000,
          message: 'one',
          context: { service: 'checkout', environment: 'test' },
        },
        {
          kind: 'log',
          source: 'console',
          level: 'info',
          timestamp: 1000,
          message: 'two',
          context: { service: 'checkout', environment: 'test' },
        },
      ],
    });

    expect(console.log).not.toBe(patchedConsoleLog);
    expect(signals.listenerCount('SIGTERM')).toBe(0);
    expect(signals.listenerCount('SIGINT')).toBe(0);
    expect(process.listenerCount('SIGTERM')).toBe(realSigtermBefore);
  });
});
