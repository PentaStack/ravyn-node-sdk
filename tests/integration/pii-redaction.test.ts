import pino from 'pino';
import { resolveConfig } from '../../src/config/resolve-config';
import { createSdk } from '../../src/sdk';

void pino;
import { InMemoryExporter } from '../../src/delivery/in-memory-exporter';
import { FakeClock } from '../support/fake-clock';
import { FakeProcessErrors } from '../support/fake-process-errors';
import { FakeProcessExit } from '../support/fake-process-exit';
import { FakeProcessSignals } from '../support/fake-process-signals';
import { decodePayload } from '../support/decode-payload';

describe('pii-redaction end-to-end', () => {
  it('redacts sensitive attributes before they reach the exporter', async () => {
    const clock = new FakeClock(1000);
    const exporter = new InMemoryExporter();
    const config = resolveConfig({
      dsn: 'https://key@ingest.pentastack.io/1',
      service: 'checkout',
      environment: 'test',
      pii: { fields: ['ssn'] },
    });
    const sdk = createSdk(config, {
      clock,
      exporter,
      signals: new FakeProcessSignals(),
      processErrors: new FakeProcessErrors(),
      processExit: new FakeProcessExit(),
    });

    const dest = sdk.getPinoDestination();
    expect(dest).toBeDefined();
    dest?.write(
      JSON.stringify({
        level: 30,
        time: 1,
        pid: 1,
        hostname: 'h',
        msg: 'order placed',
        password: 'p',
        Authorization: 'Bearer x',
        ssn: '123',
        nested: { token: 't' },
        userId: 'u-1',
      })
    );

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
          message: 'order placed',
          attributes: {
            password: '[REDACTED]',
            Authorization: '[REDACTED]',
            ssn: '[REDACTED]',
            nested: { token: '[REDACTED]' },
            userId: 'u-1',
          },
          context: { service: 'checkout', environment: 'test' },
        },
      ],
    });
  });
});
