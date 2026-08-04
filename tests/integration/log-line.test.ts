import { gunzip } from 'node:zlib';
import { promisify } from 'node:util';
import { resolveConfig } from '../../src/config/resolve-config';
import { InMemoryExporter } from '../../src/delivery/in-memory-exporter';
import { createSdk } from '../../src/sdk';
import { FakeClock } from '../support/fake-clock';
import { FakeProcessSignals } from '../support/fake-process-signals';
import { decodePayload } from '../support/decode-payload';

const gunzipAsync = promisify(gunzip);

describe('walking skeleton', () => {
  let originalConsoleLog: typeof console.log;

  beforeEach(() => {
    originalConsoleLog = console.log;
  });

  afterEach(() => {
    console.log = originalConsoleLog;
    jest.restoreAllMocks();
  });

  it('flows a logged line to the exporter as the canonical envelope', async () => {
    const clock = new FakeClock(1000);
    const exporter = new InMemoryExporter();
    const config = resolveConfig({
      dsn: 'https://key@ingest.ravyn.io/1',
      service: 'checkout',
      environment: 'test',
    });
    const fetchSpy = jest.spyOn(globalThis, 'fetch');
    const sdk = createSdk(config, { clock, exporter, signals: new FakeProcessSignals() });

    console.log('hello');
    await sdk.deliver();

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
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('POSTs the canonical envelope via the default HttpExporter', async () => {
    const clock = new FakeClock(1000);
    const config = resolveConfig({
      dsn: 'http://key@localhost:9000/ingest/telemetry',
      service: 'checkout',
      environment: 'test',
    });
    const fetchSpy: jest.SpyInstance = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(null, { status: 200 }));
    const sdk = createSdk(config, { clock, signals: new FakeProcessSignals() });

    console.log('hello');
    await sdk.deliver();

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe('http://localhost:9000/ingest/telemetry');
    expect(init.headers).toMatchObject({
      'Content-Type': 'application/json',
      'Content-Encoding': 'gzip',
    });
    const decompressed = await gunzipAsync(init.body);
    const decoded = JSON.parse(decompressed.toString());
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
