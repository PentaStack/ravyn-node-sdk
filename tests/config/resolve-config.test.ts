import { resolveConfig } from '../../src/config/resolve-config';

describe('resolveConfig transport', () => {
  const dsn = 'https://key@ingest.pentastack.io/1';

  it('resolves the default transport block when none is given', () => {
    const config = resolveConfig({ dsn });

    expect(config.transport).toEqual({
      maxBatchSize: 100,
      flushIntervalMs: 5000,
      maxQueueSize: 10_000,
      shutdownTimeoutMs: 5000,
      retry: { baseDelayMs: 250, maxDelayMs: 30_000, maxAttempts: 5 },
      breaker: { failureThreshold: 5, cooldownMs: 60_000 },
    });
  });

  it('merges partial transport overrides over the defaults', () => {
    const config = resolveConfig({ dsn, transport: { maxBatchSize: 5 } });

    expect(config.transport).toEqual({
      maxBatchSize: 5,
      flushIntervalMs: 5000,
      maxQueueSize: 10_000,
      shutdownTimeoutMs: 5000,
      retry: { baseDelayMs: 250, maxDelayMs: 30_000, maxAttempts: 5 },
      breaker: { failureThreshold: 5, cooldownMs: 60_000 },
    });
  });

  it('overrides shutdownTimeoutMs when provided', () => {
    const config = resolveConfig({ dsn, transport: { shutdownTimeoutMs: 250 } });

    expect(config.transport.shutdownTimeoutMs).toBe(250);
  });

  it('defaults debug to false and honors an override', () => {
    expect(resolveConfig({ dsn }).debug).toBe(false);
    expect(resolveConfig({ dsn, debug: true }).debug).toBe(true);
  });

  it('freezes the resolved transport block', () => {
    const config = resolveConfig({ dsn });

    expect(Object.isFrozen(config.transport)).toBe(true);
  });

  it('applies retry and breaker defaults when not specified', () => {
    const config = resolveConfig({ dsn: 'https://k@i.io/1' });
    expect(config.transport.retry).toEqual({
      baseDelayMs: 250,
      maxDelayMs: 30_000,
      maxAttempts: 5,
    });
    expect(config.transport.breaker).toEqual({
      failureThreshold: 5,
      cooldownMs: 60_000,
    });
  });

  it('merges partial retry overrides', () => {
    const config = resolveConfig({
      dsn: 'https://k@i.io/1',
      transport: { retry: { maxAttempts: 2 } },
    });
    expect(config.transport.retry.maxAttempts).toBe(2);
    expect(config.transport.retry.baseDelayMs).toBe(250);
  });
});
