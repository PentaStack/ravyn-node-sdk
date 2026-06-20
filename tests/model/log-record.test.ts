import { Attributes } from '../../src/types/attributes';
import { LogRecord } from '../../src/model/log-record';

describe('LogRecord with attributes', () => {
  it('carries a structured Attributes bag and exposes its values', () => {
    const attributes: Attributes = { requestId: 'r-1', retries: 3, ok: true };
    const record: LogRecord = {
      kind: 'log',
      source: 'console',
      level: 'info',
      timestamp: 0,
      message: 'order placed',
      context: { service: 'checkout', environment: 'test' },
      attributes,
    };

    expect(record.attributes).toEqual({ requestId: 'r-1', retries: 3, ok: true });
  });

  it('is valid without attributes (the key is optional)', () => {
    const record: LogRecord = {
      kind: 'log',
      source: 'console',
      level: 'info',
      timestamp: 0,
      message: 'no structured fields',
      context: { service: 'checkout', environment: 'test' },
    };

    expect(record.attributes).toBeUndefined();
  });
});
