import { resolveConfig } from '../../src/config/resolve-config';

describe('resolveConfig sampling', () => {
  const dsn = 'https://key@ingest.ravyn.io/1';

  it('defaults sampleRate to 1 when no sampling block is given', () => {
    expect(resolveConfig({ dsn }).sampleRate).toBe(1);
  });

  it('passes through the configured sampling.rate', () => {
    expect(resolveConfig({ dsn, sampling: { rate: 0.25 } }).sampleRate).toBe(0.25);
  });

  it('returns a frozen config with the new field', () => {
    expect(Object.isFrozen(resolveConfig({ dsn }))).toBe(true);
  });
});
