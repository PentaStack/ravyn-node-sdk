import pino from 'pino';
import winston from 'winston';
import { resolveConfig } from '../../src/config/resolve-config';
import { createSdk } from '../../src/sdk';
import { InMemoryExporter } from '../../src/delivery/in-memory-exporter';
import { FakeClock } from '../support/fake-clock';
import { FakeProcessErrors } from '../support/fake-process-errors';
import { FakeProcessExit } from '../support/fake-process-exit';
import { FakeProcessSignals } from '../support/fake-process-signals';
import { decodePayload } from '../support/decode-payload';

void pino;
void winston;

describe('full-log-capture', () => {
  let originalConsoleLog: typeof console.log;
  let originalStdoutWrite: typeof process.stdout.write;

  beforeEach(() => {
    originalConsoleLog = console.log;
    originalStdoutWrite = process.stdout.write;
  });

  afterEach(() => {
    console.log = originalConsoleLog;
    process.stdout.write = originalStdoutWrite;
    jest.restoreAllMocks();
  });

  it('captures Pino, Winston, and raw stdout writes as three distinct LogRecords', async () => {
    const clock = new FakeClock(1000);
    const exporter = new InMemoryExporter();
    const config = resolveConfig({
      dsn: 'https://key@ingest.pentastack.io/1',
      service: 'checkout',
      environment: 'test',
    });
    const sdk = createSdk(config, {
      clock,
      exporter,
      signals: new FakeProcessSignals(),
      processErrors: new FakeProcessErrors(),
      processExit: new FakeProcessExit(),
    });

    const dest = sdk.getPinoDestination();
    const transport = sdk.getWinstonTransport();
    expect(dest).toBeDefined();
    expect(transport).toBeDefined();

    dest?.write(JSON.stringify({ level: 30, time: 1, pid: 1, hostname: 'h', msg: 'pino message', userId: 'u-1' }));
    transport?.log({ message: 'winston message', level: 'info', orderId: 'o-9' }, () => undefined);
    process.stdout.write('raw log\n');

    await sdk.deliver();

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
          source: 'pino',
          timestamp: 1000,
          message: 'pino message',
          attributes: { userId: 'u-1' },
          context: { service: 'checkout', environment: 'test' },
        },
        {
          kind: 'log',
          source: 'winston',
          timestamp: 1000,
          message: 'winston message',
          attributes: { orderId: 'o-9' },
          context: { service: 'checkout', environment: 'test' },
        },
        {
          kind: 'log',
          source: 'stdout',
          timestamp: 1000,
          message: 'raw log',
          context: { service: 'checkout', environment: 'test' },
        },
      ],
    });
  });
});
