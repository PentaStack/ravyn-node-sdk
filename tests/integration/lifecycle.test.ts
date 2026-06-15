describe('lifecycle facade', () => {
  let init: typeof import('../../src/index').init;
  let flush: typeof import('../../src/index').flush;
  let original: typeof console.log;

  beforeEach(() => {
    jest.resetModules();
    ({ init, flush } = require('../../src/index'));
    original = console.log;
  });

  afterEach(() => {
    console.log = original;
    jest.restoreAllMocks();
  });

  const options = {
    dsn: 'http://key@localhost:9000/1',
    service: 'checkout',
    environment: 'test',
  };

  it('does not patch console.log on import, before init runs', () => {
    expect(console.log).toBe(original);
  });

  it('patches console.log when init runs', () => {
    init(options);

    expect(console.log).not.toBe(original);
  });

  it('is idempotent: a second init does not re-patch console.log', () => {
    init(options);
    const afterFirst = console.log;

    init(options);

    expect(console.log).toBe(afterFirst);
  });

  it('patches nothing when init is disabled', () => {
    const sdk = init({ ...options, enabled: false });

    expect(sdk).toBeUndefined();
    expect(console.log).toBe(original);
  });

  it('flush is a safe no-op when init is disabled', async () => {
    init({ ...options, enabled: false });
    const fetchSpy = jest.spyOn(globalThis, 'fetch');

    console.log('hello');
    await expect(flush()).resolves.toBeUndefined();

    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
