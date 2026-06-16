describe('shutdown facade', () => {
  let init: typeof import('../../src/index').init;
  let shutdown: typeof import('../../src/index').shutdown;
  let originalConsoleLog: typeof console.log;

  beforeEach(() => {
    jest.resetModules();
    ({ init, shutdown } = require('../../src/index'));
    originalConsoleLog = console.log;
  });

  afterEach(() => {
    console.log = originalConsoleLog;
    jest.restoreAllMocks();
  });

  it('is a safe no-op before init', async () => {
    await expect(shutdown()).resolves.toBeUndefined();
  });

  it('flushes, tears down, and is idempotent after init', async () => {
    const fetchSpy: jest.SpyInstance = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(null, { status: 200 }));
    const sigtermBefore = process.listenerCount('SIGTERM');
    init({
      dsn: 'http://key@localhost:9000/1',
      service: 'checkout',
      environment: 'test',
      transport: { shutdownTimeoutMs: 1000 },
    });

    const patchedConsoleLog = console.log;
    console.log('hello');
    await shutdown();
    await shutdown();

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(console.log).not.toBe(patchedConsoleLog);
    expect(process.listenerCount('SIGTERM')).toBe(sigtermBefore);
  });
});
