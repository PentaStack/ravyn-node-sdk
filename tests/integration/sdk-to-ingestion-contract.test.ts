import { createSdk } from '../../src/sdk';
import { resolveConfig } from '../../src/config/resolve-config';
import { LogRecord } from '../../src/model/log-record';
import { ExportPayload } from '../../src/delivery/export-payload';
import { decodePayload } from '../support/decode-payload';

interface DecodedEnvelope {
  events: Array<Record<string, unknown>>;
}

test('SDK log event matches ingestion TelemetryLog schema', async () => {
  const sentEvents: ExportPayload[] = [];
  const fakeExporter = {
    export: (payload: ExportPayload) => {
      sentEvents.push(payload);
      return { ok: true };
    },
  };
  
  const sdk = createSdk(resolveConfig({ dsn: 'https://key@localhost/proj', service: 'test' }), {
    exporter: fakeExporter as any,
  });

  const log: LogRecord = {
    kind: 'log',
    timestamp: Date.now(),
    context: { service: 'test', environment: 'dev' },
    source: 'console',
    level: 'info',
    message: 'hello',
  };
  sdk.emit(log);

  await sdk.deliver();

  // Decode the (gzip) payload that would be POSTed and inspect the envelope.
  const payload = sentEvents[0];
  if (payload === undefined) {
    throw new Error('expected a delivered payload');
  }
  const envelope = (await decodePayload(payload)) as DecodedEnvelope;
  const event = envelope.events[0];

  // Assert it matches ingestion's TelemetryLog shape
  expect(event).toMatchObject({
    kind: 'log',
    timestamp: expect.any(Number),
    message: 'hello',
    level: 'info',
    source: 'console',
    context: { service: 'test', environment: 'production' },
  });
});
