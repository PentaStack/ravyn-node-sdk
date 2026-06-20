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
import { snapshotConsole } from '../support/console-snapshot';

void pino;
void winston;

describe('full-log-capture', () => {
  let restoreConsole: () => void;
  let originalStdoutWrite: typeof process.stdout.write;

  beforeEach(() => {
    restoreConsole = snapshotConsole();
    originalStdoutWrite = process.stdout.write;
  });

  afterEach(() => {
    restoreConsole();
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

    dest?.write(
      JSON.stringify({
        level: 30,
        time: 1,
        pid: 1,
        hostname: 'h',
        msg: 'pino message',
        userId: 'u-1',
      })
    );
    transport?.log(
      { message: 'winston message', level: 'info', orderId: 'o-9' },
      () => undefined
    );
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
          level: 'info',
          timestamp: 1000,
          message: 'pino message',
          attributes: { userId: 'u-1' },
          context: { service: 'checkout', environment: 'test' },
        },
        {
          kind: 'log',
          source: 'winston',
          level: 'info',
          timestamp: 1000,
          message: 'winston message',
          attributes: { orderId: 'o-9' },
          context: { service: 'checkout', environment: 'test' },
        },
        {
          kind: 'log',
          source: 'stdout',
          level: 'info',
          timestamp: 1000,
          message: 'raw log',
          context: { service: 'checkout', environment: 'test' },
        },
      ],
    });
  });

  it('captures a user-built pino() logger with zero SDK wiring, via the stdout path', async () => {
    const clock = new FakeClock(2000);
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

    const log = pino();
    log.info({ userId: 'u-42' }, 'hello from pino');

    await sdk.deliver();

    const payload = exporter.payloads[0];
    if (payload === undefined) {
      throw new Error('expected a stored payload');
    }
    const decoded = (await decodePayload(payload)) as {
      events: Array<{
        source: string;
        level: string;
        message: string;
        attributes?: Record<string, unknown>;
      }>;
    };
    const captured = decoded.events.filter(
      (event) => event.source === 'pino' && event.message === 'hello from pino'
    );
    expect(captured).toHaveLength(1);
    expect(captured[0]).toMatchObject({
      source: 'pino',
      level: 'info',
      message: 'hello from pino',
      attributes: { userId: 'u-42' },
    });
  });
});
