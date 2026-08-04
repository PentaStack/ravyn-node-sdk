import { SpanRecord } from '../../src/model/span-record';
import { resolveConfig } from '../../src/config/resolve-config';

describe('SpanRecord', () => {
  it('is a TelemetryEvent with kind "span" and the span fields', () => {
    const record: SpanRecord = {
      kind: 'span',
      timestamp: 1000,
      context: {
        service: 'checkout',
        environment: 'test',
        traceId: 'a'.repeat(32),
        spanId: 'b'.repeat(16),
        parentSpanId: 'c'.repeat(16),
      },
      name: 'GET /',
      startTime: 1000,
      endTime: 1005,
      duration: 5,
      status: { code: 1, message: 'ok' },
      attributes: { 'http.method': 'GET' },
    };

    expect(record.kind).toBe('span');
    expect(record.duration).toBe(5);
    expect(record.status.code).toBe(1);
  });

  it('is valid without the optional parentSpanId / status.message', () => {
    const record: SpanRecord = {
      kind: 'span',
      timestamp: 1000,
      context: { service: 'checkout', environment: 'test', traceId: 'a'.repeat(32), spanId: 'b'.repeat(16) },
      name: 'span',
      startTime: 1000,
      endTime: 1000,
      duration: 0,
      status: { code: 0 },
      attributes: {},
    };

    expect(record.context.parentSpanId).toBeUndefined();
    expect(record.status.message).toBeUndefined();
  });
});

describe('resolveConfig sampling', () => {
  it('passes sampling.traces through when present', () => {
    expect(resolveConfig({ dsn: 'https://k@i.io/1', sampling: { traces: 0.25 } }).sampling).toEqual({ traces: 0.25 });
  });

  it('omits sampling when the caller does not supply it', () => {
    expect('sampling' in resolveConfig({ dsn: 'https://k@i.io/1' })).toBe(false);
  });
});
