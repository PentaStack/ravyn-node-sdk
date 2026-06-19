import { resolveConfig } from '../../src/config/resolve-config';

describe('resolveConfig pii redact', () => {
  const dsn = 'https://key@ingest.pentastack.io/1';

  it('includes the redaction defaults when no pii block is given', () => {
    const redact = resolveConfig({ dsn }).redact;

    expect(redact).toContain('authorization');
    expect(redact).toContain('password');
  });

  it('appends custom fields to the defaults', () => {
    const redact = resolveConfig({ dsn, pii: { fields: ['ssn'] } }).redact;

    expect(redact).toContain('ssn');
    expect(redact).toContain('authorization');
  });

  it('drops the defaults when redactDefaults is false, keeping only fields', () => {
    const redact = resolveConfig({
      dsn,
      pii: { fields: ['ssn'], redactDefaults: false },
    }).redact;

    expect(redact).toEqual(['ssn']);
  });

  it('keeps the defaults when redactDefaults is explicitly true', () => {
    const redact = resolveConfig({ dsn, pii: { redactDefaults: true } }).redact;

    expect(redact).toContain('authorization');
  });

  it('freezes the resolved redact list', () => {
    expect(Object.isFrozen(resolveConfig({ dsn }).redact)).toBe(true);
  });
});
