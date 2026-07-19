import { createSdk } from '../../src/sdk';
import { resolveConfig } from '../../src/config/resolve-config';
import { EventContext } from '../../src/model/event-context';
import { TelemetryEvent } from '../../src/model/telemetry-event';

test('SDK log event matches ingestion TelemetryLog schema', async () => {
  const sentEvents: unknown[] = [];
  const fakeExporter = { 
    export: (payload: any) => { 
      sentEvents.push(payload); 
      return { ok: true }; 
    } 
  };
  
  const sdk = createSdk(resolveConfig({ dsn: 'https://key@localhost/proj', service: 'test' }), {
    exporter: fakeExporter as any,
  });

  sdk.emit({
    kind: 'log', 
    timestamp: Date.now(),
    context: { service: 'test', environment: 'dev' },
    source: 'console', 
    level: 'info', 
    message: 'hello',
  });

  await sdk.deliver();

  // Parse the JSON that would be POSTed
  const envelope = JSON.parse(sentEvents[0] as string);
  const event = envelope.events[0];

  // Assert it matches ingestion's TelemetryLog shape
  expect(event).toMatchObject({
    kind: 'log',
    timestamp: expect.any(Number),
    message: 'hello',
    level: 'info',
    source: 'console',
    context: { service: 'test', environment: 'dev' },
  });
});
