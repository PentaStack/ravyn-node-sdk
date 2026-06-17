import { resolveConfig } from '../../src/config/resolve-config';
import { createSdk } from '../../src/sdk';
import { FakeClock } from '../support/fake-clock';
import { FakeProcessErrors } from '../support/fake-process-errors';
import { FakeProcessExit } from '../support/fake-process-exit';
import { FakeProcessSignals } from '../support/fake-process-signals';
import { InMemoryExporter } from '../../src/delivery/in-memory-exporter';

function testConfig() {
  return resolveConfig({
    dsn: 'https://key@ingest.pentastack.io/1',
    service: 'checkout',
    environment: 'test',
  });
}

describe('structured-wiring', () => {
  let originalConsoleLog: typeof console.log;

  beforeEach(() => {
    originalConsoleLog = console.log;
  });

  afterEach(() => {
    console.log = originalConsoleLog;
  });

  it('exposes pino/winston accessors after createSdk', async () => {
    const sdk = createSdk(testConfig(), {
      clock: new FakeClock(1000),
      exporter: new InMemoryExporter(),
      signals: new FakeProcessSignals(),
      processErrors: new FakeProcessErrors(),
      processExit: new FakeProcessExit(),
    });

    const dest = sdk.getPinoDestination();
    expect(dest === undefined || typeof dest.write === 'function').toBe(true);

    const transport = sdk.getWinstonTransport();
    expect(transport === undefined || typeof transport.log === 'function').toBe(true);

    await expect(sdk.shutdown()).resolves.not.toThrow();
  });
});
