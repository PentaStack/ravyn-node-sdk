import { ExportResultCode } from '@opentelemetry/core';
import { OtelMetricExporter } from '../../src/metrics/otel-metric-exporter';
import { MetricRecord } from '../../src/model/metric-record';
import { TelemetryEvent } from '../../src/model/telemetry-event';
import { SdkConfig } from '../../src/config/config';
import { resolveConfig } from '../../src/config/resolve-config';
import { Diagnostics } from '../../src/foundation/diagnostics';
import { recordingDispatcher } from '../support/recording-dispatcher';
import { testDiagnostics } from '../support/fake-diagnostics';
import { gauge, histogram, sum, makeResourceMetrics } from '../support/make-resource-metrics';
import { AttributeRedactor } from '../../src/processing/attribute-redactor';

function isMetricRecord(event: TelemetryEvent): event is MetricRecord {
  return event.kind === 'metric';
}

const config: SdkConfig = resolveConfig({
  dsn: 'https://k@i.io/1',
  service: 'checkout',
  environment: 'test',
  release: '1.2.3',
});

const diagnostics = testDiagnostics();
const redactor = new AttributeRedactor(config.redact);

describe('OtelMetricExporter', () => {
  it('enqueues one frozen MetricRecord per data point across instruments', () => {
    const { dispatcher, enqueued } = recordingDispatcher();
    const callbacks: ExportResultCode[] = [];

    new OtelMetricExporter(dispatcher, config, diagnostics, redactor).export(
      makeResourceMetrics([
        gauge('process.memory.rss', 'By', [
          { value: 42, attributes: { host: 'a' }, endTime: [1, 500_000_000] },
          { value: 7, attributes: { host: 'b' }, endTime: [1, 500_000_000] },
        ]),
        gauge('process.cpu.usage', 'us', [{ value: 99 }]),
      ]),
      (result) => callbacks.push(result.code)
    );

    expect(enqueued).toHaveLength(3);
    const first = enqueued[0];
    if (first === undefined || !isMetricRecord(first)) {
      throw new Error('expected a MetricRecord');
    }
    expect(first.kind).toBe('metric');
    expect(first.name).toBe('process.memory.rss');
    expect(first.unit).toBe('By');
    expect(first.value).toBe(42);
    expect(first.attributes).toEqual({ host: 'a' });
    expect(first.timestamp).toBe(1500);
    expect(Object.isFrozen(first)).toBe(true);
    expect(Object.isFrozen(first.context)).toBe(true);
    expect(callbacks).toEqual([ExportResultCode.SUCCESS]);
  });

  it('omits unit when empty and never carries trace fields', () => {
    const { dispatcher, enqueued } = recordingDispatcher();

    new OtelMetricExporter(dispatcher, config, diagnostics, redactor).export(
      makeResourceMetrics([gauge('counter', '', [{ value: 1 }])]),
      () => undefined
    );

    const record = enqueued[0];
    if (record === undefined || !isMetricRecord(record)) {
      throw new Error('expected a MetricRecord');
    }
    expect('unit' in record).toBe(false);
    expect(record.context).toEqual({ service: 'checkout', environment: 'test', release: '1.2.3' });
    expect('traceId' in record.context).toBe(false);
    expect('spanId' in record.context).toBe(false);
  });

  it('enqueues sum data points alongside gauges', () => {
    const { dispatcher, enqueued } = recordingDispatcher();

    new OtelMetricExporter(dispatcher, config, diagnostics, redactor).export(
      makeResourceMetrics([sum('http.requests', '1', [{ value: 10 }])]),
      () => undefined
    );

    const record = enqueued[0];
    if (record === undefined || !isMetricRecord(record)) {
      throw new Error('expected a MetricRecord');
    }
    expect(record.name).toBe('http.requests');
    expect(record.value).toBe(10);
  });

  it('redacts sensitive data point attributes before enqueueing', () => {
    const { dispatcher, enqueued } = recordingDispatcher();

    new OtelMetricExporter(dispatcher, config, diagnostics, redactor).export(
      makeResourceMetrics([
        sum('http.requests', '1', [
          { value: 1, attributes: { 'http.request.header.authorization': 'Bearer x', route: '/orders' } },
        ]),
      ]),
      () => undefined
    );

    const record = enqueued[0];
    if (record === undefined || !isMetricRecord(record)) {
      throw new Error('expected a MetricRecord');
    }
    expect(record.attributes).toEqual({
      'http.request.header.authorization': '[REDACTED]',
      route: '/orders',
    });
  });

  it('skips unsupported metrics and warns instead of dropping silently', () => {
    const { dispatcher, enqueued } = recordingDispatcher();
    const warnings: string[] = [];
    const verbose = new Diagnostics(true, (line) => warnings.push(line), []);

    new OtelMetricExporter(dispatcher, config, verbose, redactor).export(
      makeResourceMetrics([histogram('request.duration'), gauge('process.cpu.usage', 'us', [{ value: 5 }])]),
      () => undefined
    );

    expect(enqueued).toHaveLength(1);
    const record = enqueued[0];
    if (record === undefined || !isMetricRecord(record)) {
      throw new Error('expected a MetricRecord');
    }
    expect(record.name).toBe('process.cpu.usage');
    expect(warnings.some((line) => line.includes('request.duration'))).toBe(true);
  });

  it('calls back FAILED when enqueue throws, and never rethrows', () => {
    const { dispatcher } = recordingDispatcher({ throwOnEnqueue: true });
    const callbacks: ExportResultCode[] = [];

    expect(() =>
      new OtelMetricExporter(dispatcher, config, diagnostics, redactor).export(
        makeResourceMetrics([gauge('process.cpu.usage', 'us', [{ value: 1 }])]),
        (result) => callbacks.push(result.code)
      )
    ).not.toThrow();
    expect(callbacks).toEqual([ExportResultCode.FAILED]);
  });

  it('forceFlush and shutdown resolve without enqueueing', async () => {
    const { dispatcher, enqueued } = recordingDispatcher();
    const exporter = new OtelMetricExporter(dispatcher, config, diagnostics, redactor);
    await exporter.forceFlush();
    await exporter.shutdown();
    expect(enqueued).toHaveLength(0);
  });
});
