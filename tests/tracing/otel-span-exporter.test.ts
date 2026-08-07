import { ExportResultCode } from '@opentelemetry/core';
import { OtelSpanExporter } from '../../src/tracing/otel-span-exporter';
import { SpanRecord } from '../../src/model/span-record';
import { TelemetryEvent } from '../../src/model/telemetry-event';
import { SdkConfig } from '../../src/config/config';
import { resolveConfig } from '../../src/config/resolve-config';
import { recordingDispatcher } from '../support/recording-dispatcher';
import { makeReadableSpan } from '../support/make-readable-span';
import { AttributeRedactor } from '../../src/processing/attribute-redactor';

function isSpanRecord(event: TelemetryEvent): event is SpanRecord {
  return event.kind === 'span';
}

const config: SdkConfig = resolveConfig({ dsn: 'https://k@i.io/1', service: 'checkout', environment: 'test' });
const redactor = new AttributeRedactor(config.redact);

describe('OtelSpanExporter', () => {
  it('enqueues one SpanRecord per span with correct traceId/spanId/name/duration/status', () => {
    const { dispatcher, enqueued } = recordingDispatcher();
    const callbacks: ExportResultCode[] = [];

    new OtelSpanExporter(dispatcher, config, redactor).export(
      [makeReadableSpan({ traceId: 'a'.repeat(32), spanId: 'b'.repeat(16), name: 'GET /',
        startTime: [1, 500_000_000], endTime: [1, 505_000_000] })],
      (r) => callbacks.push(r.code)
    );

    expect(enqueued).toHaveLength(1);
    const first = enqueued[0];
    if (first === undefined) { throw new Error('expected an enqueued event'); }
    if (!isSpanRecord(first)) { throw new Error('expected a SpanRecord'); }
    expect(first.context.traceId).toBe('a'.repeat(32));
    expect(first.context.spanId).toBe('b'.repeat(16));
    expect(first.kind).toBe('span');
    expect(first.duration).toBe(5);
    expect(first.status.code).toBe(0);
    expect(callbacks).toEqual([ExportResultCode.SUCCESS]);
  });

  it('converts HrTime [s, ns] to milliseconds', () => {
    const { dispatcher, enqueued } = recordingDispatcher();
    new OtelSpanExporter(dispatcher, config, redactor).export(
      [makeReadableSpan({ startTime: [1, 500_000_000], endTime: [2, 0] })],
      () => undefined
    );
    const first = enqueued[0];
    if (first === undefined) { throw new Error('expected an enqueued event'); }
    if (!isSpanRecord(first)) { throw new Error('expected a SpanRecord'); }
    expect(first.startTime).toBe(1500);
    expect(first.endTime).toBe(2000);
    expect(first.duration).toBe(500);
  });

  it('calls resultCallback FAILED when enqueue throws, and never rethrows', () => {
    const { dispatcher } = recordingDispatcher({ throwOnEnqueue: true });
    const callbacks: ExportResultCode[] = [];

    expect(() =>
      new OtelSpanExporter(dispatcher, config, redactor).export([makeReadableSpan()], (r) => callbacks.push(r.code))
    ).not.toThrow();
    expect(callbacks).toEqual([ExportResultCode.FAILED]);
  });

  it('redacts sensitive span attributes before enqueueing', () => {
    const { dispatcher, enqueued } = recordingDispatcher();

    new OtelSpanExporter(dispatcher, config, redactor).export(
      [makeReadableSpan({ attributes: {
        'http.request.header.authorization': 'Bearer secret',
        'http.request.method': 'POST',
      } })],
      () => undefined
    );

    const first = enqueued[0];
    if (first === undefined) { throw new Error('expected an enqueued event'); }
    if (!isSpanRecord(first)) { throw new Error('expected a SpanRecord'); }
    expect(first.attributes).toEqual({
      'http.request.header.authorization': '[REDACTED]',
      'http.request.method': 'POST',
    });
  });

  it('shutdown resolves without enqueueing', async () => {
    const { dispatcher, enqueued } = recordingDispatcher();
    await new OtelSpanExporter(dispatcher, config, redactor).shutdown();
    expect(enqueued).toHaveLength(0);
  });
});
