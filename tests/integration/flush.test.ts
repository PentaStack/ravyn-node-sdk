import { decodePayload } from '../support/decode-payload';

describe('flush facade', () => {
  let init: typeof import('../../src/index').init;
  let flush: typeof import('../../src/index').flush;
  let originalConsoleLog: typeof console.log;

  beforeEach(() => {
    jest.resetModules();
    ({ init, flush } = require('../../src/index'));
    originalConsoleLog = console.log;
  });

  afterEach(() => {
    console.log = originalConsoleLog;
    jest.restoreAllMocks();
  });

  function initSdk(): void {
    init({
      dsn: 'http://key@localhost:9000/1',
      service: 'checkout',
      environment: 'test',
    });
  }

  it('drains the pending batch through the exporter and empties the buffer', async () => {
    const fetchSpy: jest.SpyInstance = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(null, { status: 200 }));
    initSdk();

    console.log('hello');
    await flush();

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [, requestInit] = fetchSpy.mock.calls[0];
    const decoded = await decodePayload({ body: requestInit.body, contentEncoding: 'gzip' });
    expect(decoded).toEqual({
      sentAt: expect.any(Number),
      sdk: { name: expect.any(String), version: expect.any(String) },
      events: [
        {
          kind: 'log',
          source: 'console',
          level: 'info',
          timestamp: expect.any(Number),
          message: 'hello',
          context: { service: 'checkout', environment: 'test' },
        },
      ],
    });

    await flush();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('resolves only after the export settles', async () => {
    const order: string[] = [];
    let releaseExport: () => void = () => undefined;
    jest.spyOn(globalThis, 'fetch').mockReturnValue(
      new Promise<Response>((resolve) => {
        releaseExport = () => {
          order.push('exported');
          resolve(new Response(null, { status: 200 }));
        };
      })
    );
    initSdk();

    console.log('hello');
    const flushed = flush().then(() => order.push('flushed'));

    await Promise.resolve();
    expect(order).toEqual([]);

    releaseExport();
    await flushed;

    expect(order).toEqual(['exported', 'flushed']);
  });

  it('resolves normally when the export fails', async () => {
    jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('network down'));
    init({
      dsn: 'http://key@localhost:9000/1',
      service: 'checkout',
      environment: 'test',
      transport: { retry: { maxAttempts: 0 }, breaker: { failureThreshold: 1 } },
    });

    console.log('hello');

    await expect(flush()).resolves.toBeUndefined();
  });

  it('is a safe no-op before init', async () => {
    const fetchSpy = jest.spyOn(globalThis, 'fetch');

    await expect(flush()).resolves.toBeUndefined();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
