import { isPlainObject } from '../../src/foundation/is-plain-object';
import { isLogRecord } from '../../src/model/is-log-record';
import { LogRecord } from '../../src/model/log-record';
import { TelemetryEvent } from '../../src/model/telemetry-event';
import { AttributeRedactor } from '../../src/processing/attribute-redactor';
import { PiiRedactor } from '../../src/processing/pii-redactor';
import { Attributes } from '../../src/types/attributes';

function logWith(attributes: Attributes): LogRecord {
  return {
    kind: 'log',
    timestamp: 1,
    context: { service: 's', environment: 'e' },
    source: 'test',
    level: 'info',
    message: 'm',
    attributes,
  };
}

function attrs(event: TelemetryEvent): Attributes {
  if (!isLogRecord(event) || event.attributes === undefined) {
    throw new Error('expected a log record with attributes');
  }
  return event.attributes;
}

function deepFrozen(value: unknown): boolean {
  if (Array.isArray(value)) {
    return Object.isFrozen(value) && value.every(deepFrozen);
  }
  if (isPlainObject(value)) {
    return Object.isFrozen(value) && Object.values(value).every(deepFrozen);
  }
  return true;
}

describe('PiiRedactor', () => {
  it('passes a non-log event through by reference', () => {
    const event: TelemetryEvent = {
      kind: 'error',
      timestamp: 1,
      context: { service: 's', environment: 'e' },
    };

    expect(new PiiRedactor(new AttributeRedactor(['password'])).process(event)).toBe(event);
  });

  it('passes a log without attributes through by reference', () => {
    const event: LogRecord = {
      kind: 'log',
      timestamp: 1,
      context: { service: 's', environment: 'e' },
      source: 'test',
      level: 'info',
      message: 'm',
    };

    expect(new PiiRedactor(new AttributeRedactor(['password'])).process(event)).toBe(event);
  });

  it('masks top-level sensitive keys case-insensitively and keeps the rest', () => {
    const out = new PiiRedactor(new AttributeRedactor(['password', 'authorization'])).process(
      logWith({ password: 'p', Authorization: 'Bearer x', userId: 42 })
    );

    expect(attrs(out)).toEqual({
      password: '[REDACTED]',
      Authorization: '[REDACTED]',
      userId: 42,
    });
  });

  it('redacts nested objects and arrays of objects recursively', () => {
    const out = new PiiRedactor(new AttributeRedactor(['token'])).process(
      logWith({
        user: { name: 'a', token: 't' },
        events: [
          { token: 't1', ok: 1 },
          { token: 't2', ok: 2 },
        ],
      })
    );

    expect(attrs(out)).toEqual({
      user: { name: 'a', token: '[REDACTED]' },
      events: [
        { token: '[REDACTED]', ok: 1 },
        { token: '[REDACTED]', ok: 2 },
      ],
    });
  });

  it('masks a matched key whose value is an object without recursing into it', () => {
    const out = new PiiRedactor(new AttributeRedactor(['authorization'])).process(
      logWith({ Authorization: { scheme: 'Bearer', raw: 'x' } })
    );

    expect(attrs(out)).toEqual({ Authorization: '[REDACTED]' });
  });

  it('returns a new deeply frozen event and never mutates the input', () => {
    const input = logWith({ ssn: '123', nested: { ssn: '456' }, list: [{ ssn: '789' }] });
    const snapshot = JSON.parse(JSON.stringify(input));

    const out = new PiiRedactor(new AttributeRedactor(['ssn'])).process(input);

    expect(out).not.toBe(input);
    expect(Object.isFrozen(out)).toBe(true);
    expect(deepFrozen(attrs(out))).toBe(true);
    expect(input).toEqual(snapshot);
    expect(attrs(out)).toEqual({
      ssn: '[REDACTED]',
      nested: { ssn: '[REDACTED]' },
      list: [{ ssn: '[REDACTED]' }],
    });
  });
});
