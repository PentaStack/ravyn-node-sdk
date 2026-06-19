import { ConfigError } from '../../src/config/config-error';
import { resolveConfig } from '../../src/config/resolve-config';
import { validateOptions } from '../../src/config/validate-options';

const valid = { dsn: 'https://key@ingest.pentastack.io/1' };

describe('validateOptions', () => {
  it('rejects ratios outside [0, 1]', () => {
    expect(() => validateOptions({ ...valid, sampling: { traces: 1.5 } })).toThrow(
      ConfigError
    );
    expect(() => validateOptions({ ...valid, sampling: { rate: -0.1 } })).toThrow(
      ConfigError
    );
  });

  it('rejects non-positive positive fields', () => {
    expect(() =>
      validateOptions({ ...valid, transport: { maxBatchSize: 0 } })
    ).toThrow(ConfigError);
    expect(() =>
      validateOptions({ ...valid, transport: { flushIntervalMs: -1 } })
    ).toThrow(ConfigError);
    expect(() =>
      validateOptions({ ...valid, transport: { maxQueueSize: 0 } })
    ).toThrow(ConfigError);
    expect(() =>
      validateOptions({ ...valid, transport: { shutdownTimeoutMs: -5 } })
    ).toThrow(ConfigError);
    expect(() =>
      validateOptions({ ...valid, transport: { retry: { baseDelayMs: 0 } } })
    ).toThrow(ConfigError);
    expect(() =>
      validateOptions({ ...valid, transport: { retry: { maxDelayMs: -1 } } })
    ).toThrow(ConfigError);
    expect(() =>
      validateOptions({ ...valid, transport: { retry: { maxAttempts: -1 } } })
    ).toThrow(ConfigError);
    expect(() =>
      validateOptions({ ...valid, transport: { breaker: { failureThreshold: 0 } } })
    ).toThrow(ConfigError);
    expect(() =>
      validateOptions({ ...valid, transport: { breaker: { cooldownMs: -1 } } })
    ).toThrow(ConfigError);
    expect(() =>
      validateOptions({ ...valid, metrics: { intervalMs: -1 } })
    ).toThrow(ConfigError);
  });

  it('rejects non-finite numbers', () => {
    expect(() =>
      validateOptions({ ...valid, sampling: { traces: Number.NaN } })
    ).toThrow(ConfigError);
    expect(() =>
      validateOptions({ ...valid, transport: { maxBatchSize: Number.POSITIVE_INFINITY } })
    ).toThrow(ConfigError);
  });

  it('accumulates every failure into one error', () => {
    expect(() =>
      validateOptions({
        ...valid,
        sampling: { traces: 1.5 },
        transport: { maxBatchSize: 0 },
      })
    ).toThrow(/sampling\.traces.*transport\.maxBatchSize/);
  });

  it('accepts valid and omitted inputs', () => {
    expect(() => validateOptions(valid)).not.toThrow();
    expect(() =>
      validateOptions({
        ...valid,
        sampling: { traces: 0, rate: 1 },
        transport: {
          maxBatchSize: 10,
          flushIntervalMs: 1000,
          maxQueueSize: 100,
          shutdownTimeoutMs: 2000,
          retry: { baseDelayMs: 1, maxDelayMs: 10, maxAttempts: 0 },
          breaker: { failureThreshold: 5, cooldownMs: 1000 },
        },
        metrics: { intervalMs: 1 },
      })
    ).not.toThrow();
  });
});

describe('resolveConfig validation wiring', () => {
  it('throws ConfigError at resolve time on invalid config', () => {
    expect(() =>
      resolveConfig({ ...valid, transport: { maxBatchSize: 0 } })
    ).toThrow(ConfigError);
  });

  it('resolves a frozen config on valid input', () => {
    const config = resolveConfig(valid);
    expect(Object.isFrozen(config)).toBe(true);
    expect(config.enabled).toBe(true);
  });
});
