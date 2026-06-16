import { resolveConfig } from '../../src/config/resolve-config';
import { createSdk } from '../../src/sdk';
import { FakeClock } from '../support/fake-clock';
import { FakeProcessSignals } from '../support/fake-process-signals';
import { FixedRandomness } from '../support/fixed-randomness';
import { ExportPayload } from '../../src/delivery/export-payload';
import { ExportResult } from '../../src/delivery/exporter';

describe('flaky delivery', () => {
  let originalConsoleLog: typeof console.log;

  beforeEach(() => {
    originalConsoleLog = console.log;
  });

  afterEach(() => {
    console.log = originalConsoleLog;
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('recovers after the breaker opens and cooldown elapses', async () => {
    const clock = new FakeClock(0);
    const randomness = new FixedRandomness(0);
    let shouldFail = true;
    let receivedCount = 0;
    const flakyExporter = {
      export: async (_payload: ExportPayload): Promise<ExportResult> => {
        if (!shouldFail) {
          receivedCount += 1;
        }
        return { ok: !shouldFail };
      },
    };
    const config = resolveConfig({
      dsn: 'https://key@ingest.pentastack.io/1',
      transport: {
        retry: { maxAttempts: 1, baseDelayMs: 100, maxDelayMs: 100 },
        breaker: { failureThreshold: 1, cooldownMs: 5_000 },
      },
    });
    const sdk = createSdk(config, {
      clock,
      exporter: flakyExporter,
      randomness,
      signals: new FakeProcessSignals(),
    });

    jest.useFakeTimers();

    console.log('before failure');
    await jest.runAllTimersAsync();

    shouldFail = false;
    clock.advance(5_000);

    console.log('after recovery');
    await sdk.deliver();

    expect(receivedCount).toBeGreaterThan(0);
  });
});
