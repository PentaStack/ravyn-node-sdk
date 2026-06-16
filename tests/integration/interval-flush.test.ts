import { resolveConfig } from '../../src/config/resolve-config';
import { InMemoryExporter } from '../../src/delivery/in-memory-exporter';
import { createSdk } from '../../src/sdk';
import { FakeClock } from '../support/fake-clock';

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
    createSdk(config, { clock: new FakeClock(1000), exporter });

    console.log('hello');
    expect(exporter.envelopes).toHaveLength(0);

    await jest.advanceTimersByTimeAsync(5000);

    expect(exporter.envelopes).toEqual([
      {
        sentAt: 1000,
        sdk: { name: expect.any(String), version: expect.any(String) },
        events: [
          {
            kind: 'log',
            timestamp: 1000,
            message: 'hello',
            context: { service: 'checkout', environment: 'test' },
          },
        ],
      },
    ]);
  });
});
