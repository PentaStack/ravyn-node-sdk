import { isPlainObject } from '../../src/foundation/is-plain-object';
import { AttributeRedactor } from '../../src/processing/attribute-redactor';

function deepFrozen(value: unknown): boolean {
  if (Array.isArray(value)) {
    return Object.isFrozen(value) && value.every(deepFrozen);
  }
  if (isPlainObject(value)) {
    return Object.isFrozen(value) && Object.values(value).every(deepFrozen);
  }
  return true;
}

describe('AttributeRedactor', () => {
  it('masks an exact key match case-insensitively and keeps the rest', () => {
    const out = new AttributeRedactor(['authorization']).redact({
      Authorization: 'Bearer x',
      userId: 42,
    });

    expect(out).toEqual({ Authorization: '[REDACTED]', userId: 42 });
  });

  it('masks a dotted OTel attribute whose final segment is sensitive', () => {
    const out = new AttributeRedactor(['authorization', 'set-cookie']).redact({
      'http.request.header.authorization': 'Bearer x',
      'http.response.header.set-cookie': 'sid=1',
      'http.request.method': 'POST',
    });

    expect(out).toEqual({
      'http.request.header.authorization': '[REDACTED]',
      'http.response.header.set-cookie': '[REDACTED]',
      'http.request.method': 'POST',
    });
  });

  it('matches a sensitive segment anywhere in a dotted key', () => {
    const out = new AttributeRedactor(['token']).redact({
      'auth.token.issuer': 'idp',
      'db.system': 'postgresql',
    });

    expect(out).toEqual({ 'auth.token.issuer': '[REDACTED]', 'db.system': 'postgresql' });
  });

  it('leaves a dotted key alone when no segment matches', () => {
    const out = new AttributeRedactor(['secret']).redact({ 'db.statement': 'select 1' });

    expect(out).toEqual({ 'db.statement': 'select 1' });
  });

  it('recurses into nested objects and arrays of objects', () => {
    const out = new AttributeRedactor(['token']).redact({
      user: { name: 'a', token: 't' },
      events: [{ token: 't1', ok: 1 }],
    });

    expect(out).toEqual({
      user: { name: 'a', token: '[REDACTED]' },
      events: [{ token: '[REDACTED]', ok: 1 }],
    });
  });

  it('returns a deeply frozen copy and never mutates the input', () => {
    const input = { ssn: '123', nested: { ssn: '456' }, list: [{ ssn: '789' }] };
    const snapshot = JSON.parse(JSON.stringify(input));

    const out = new AttributeRedactor(['ssn']).redact(input);

    expect(out).not.toBe(input);
    expect(deepFrozen(out)).toBe(true);
    expect(input).toEqual(snapshot);
  });
});
