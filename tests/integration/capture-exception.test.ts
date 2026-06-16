import { resolveConfig } from '../../src/config/resolve-config';
import { InMemoryExporter } from '../../src/delivery/in-memory-exporter';
import { createSdk } from '../../src/sdk';
import { FakeClock } from '../support/fake-clock';
import { FakeProcessSignals } from '../support/fake-process-signals';
import { FakeProcessErrors } from '../support/fake-process-errors';
import { FakeProcessExit } from '../support/fake-process-exit';
import { decodePayload } from '../support/decode-payload';
import { captureException } from '../../src/index';

const config = resolveConfig({
  dsn: 'https://key@ingest.pentastack.io/1',
  service: 'test-svc',
  environment: 'test',
});

describe('GlobalErrorHooks wiring', () => {
  it('installs uncaught and rejection handlers when createSdk is called', () => {
    const processErrors = new FakeProcessErrors();
    createSdk(config, {
      clock: new FakeClock(0),
      exporter: new InMemoryExporter(),
      signals: new FakeProcessSignals(),
      processErrors,
      processExit: new FakeProcessExit(),
    });

    expect(processErrors.uncaughtExceptionListenerCount()).toBe(1);
    expect(processErrors.unhandledRejectionListenerCount()).toBe(1);
  });
});

describe('captureException', () => {
  it('is a silent no-op before init()', () => {
    expect(() => captureException(new Error('boom'))).not.toThrow();
  });

  it('reaches the in-memory exporter as a fatal:false ErrorEvent after init', async () => {
    const clock = new FakeClock(1000);
    const exporter = new InMemoryExporter();
    const sdk = createSdk(config, {
      clock,
      exporter,
      signals: new FakeProcessSignals(),
      processErrors: new FakeProcessErrors(),
      processExit: new FakeProcessExit(),
    });

    sdk.captureException(new Error('oops'));
    await sdk.deliver();

    expect(exporter.payloads).toHaveLength(1);
    const payload = exporter.payloads[0];
    if (payload === undefined) { throw new Error('expected a payload'); }
    const decoded = await decodePayload(payload);
    expect(decoded).toMatchObject({
      events: [{ kind: 'error', fatal: false, message: 'oops', name: 'Error' }],
    });
  });
});
