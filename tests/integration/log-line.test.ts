import { resolveConfig } from '../../src/config/resolve-config';
import { InMemoryExporter } from '../../src/delivery/in-memory-exporter';
import { createSdk } from '../../src/sdk';
import { FakeClock } from '../support/fake-clock';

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
      dsn: 'https://key@ingest.pentastack.io/1',
      service: 'checkout',
      environment: 'test',
    });
    const fetchSpy = jest.spyOn(globalThis, 'fetch');
    const sdk = createSdk(config, { clock, exporter });

    console.log('hello');
    await sdk.deliver();

    expect(exporter.envelopes).toHaveLength(1);
    expect(exporter.envelopes[0]).toEqual({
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
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('POSTs the canonical envelope via the default HttpExporter', async () => {
    const clock = new FakeClock(1000);
    const config = resolveConfig({
      dsn: 'http://key@localhost:9000/1',
      service: 'checkout',
      environment: 'test',
    });
    const fetchSpy: jest.SpyInstance = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(null, { status: 200 }));
    const sdk = createSdk(config, { clock });

    console.log('hello');
    await sdk.deliver();

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe('http://localhost:9000');
    expect(JSON.parse(init.body)).toEqual({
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
    });
  });
});
