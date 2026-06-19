import { resolveConfig } from '../../src/config/resolve-config';

describe('resolveConfig metrics', () => {
  const dsn = 'https://key@ingest.pentastack.io/1';

  it('passes metrics through when provided', () => {
    expect(resolveConfig({ dsn, metrics: { intervalMs: 5000 } }).metrics).toEqual({
      intervalMs: 5000,
    });
  });

  it('omits metrics when not provided', () => {
    expect(resolveConfig({ dsn }).metrics).toBeUndefined();
  });
});
