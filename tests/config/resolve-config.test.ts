import { resolveConfig } from '../../src/config/resolve-config';

describe('resolveConfig transport', () => {
  const dsn = 'https://key@ingest.pentastack.io/1';

  it('resolves the default transport block when none is given', () => {
    const config = resolveConfig({ dsn });

    expect(config.transport).toEqual({
      maxBatchSize: 100,
      flushIntervalMs: 5000,
      maxQueueSize: 10_000,
    });
  });

  it('merges partial transport overrides over the defaults', () => {
    const config = resolveConfig({ dsn, transport: { maxBatchSize: 5 } });

    expect(config.transport).toEqual({
      maxBatchSize: 5,
      flushIntervalMs: 5000,
      maxQueueSize: 10_000,
    });
  });

  it('freezes the resolved transport block', () => {
    const config = resolveConfig({ dsn });

    expect(Object.isFrozen(config.transport)).toBe(true);
  });
});
