import { resolveConfig } from '../../src/config/resolve-config';
import { InMemoryExporter } from '../../src/delivery/in-memory-exporter';
import { createSdk } from '../../src/sdk';
import { FakeClock } from '../support/fake-clock';
import { FakeProcessSignals } from '../support/fake-process-signals';
import { decodePayload } from '../support/decode-payload';

function settleNative(): Promise<void> {
  return new Promise((resolve) => { jest.useRealTimers(); setTimeout(resolve, 50); });
}

describe('interval flush', () => {
  let originalConsoleLog: typeof console.log;

  beforeEach(() => {
    jest.useFakeTimers();
    originalConsoleLog = console.log;
  });

  afterEach(() => {
    console.log = originalConsoleLog;
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('exports a logged line after the flush interval without an explicit deliver', async () => {
    const exporter = new InMemoryExporter();
    const config = resolveConfig({
      dsn: 'https://key@ingest.pentastack.io/1',
      service: 'checkout',
      environment: 'test',
      transport: { flushIntervalMs: 5000 },
    });
    createSdk(config, { clock: new FakeClock(1000), exporter, signals: new FakeProcessSignals() });

    console.log('hello');
    expect(exporter.payloads).toHaveLength(0);

    jest.advanceTimersByTime(5000);
    await settleNative();

    expect(exporter.payloads).toHaveLength(1);
    const payload = exporter.payloads[0];
    if (payload === undefined) { throw new Error('expected a stored payload'); }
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
          message: 'hello',
          context: { service: 'checkout', environment: 'test' },
        },
      ],
    });
  });
});
