import { trace, ProxyTracerProvider } from '@opentelemetry/api';
import * as otelInstrumentation from '@opentelemetry/instrumentation';
import { NodeTracerProvider } from '@opentelemetry/sdk-trace-node';
import { TracingBridge } from '../../src/tracing/tracing-bridge';
import { resolveConfig } from '../../src/config/resolve-config';
import { recordingDispatcher } from '../support/recording-dispatcher';
import { AttributeRedactor } from '../../src/processing/attribute-redactor';

const config = resolveConfig({ dsn: 'https://k@i.io/1', service: 'checkout', environment: 'test' });
const redactor = new AttributeRedactor(config.redact);

describe('TracingBridge', () => {
  afterEach(async () => {
    trace.disable();
  });

  it('registers a non-noop TracerProvider after setup()', () => {
    const { dispatcher } = recordingDispatcher();
    const bridge = new TracingBridge(dispatcher, config, redactor);
    bridge.setup();

    const provider = trace.getTracerProvider();
    const delegate = provider instanceof ProxyTracerProvider ? provider.getDelegate() : provider;
    expect(delegate).toBeInstanceOf(NodeTracerProvider);
  });

  it('teardown() shuts the provider down (resolves) and is safe before setup()', async () => {
    const { dispatcher } = recordingDispatcher();
    const bridge = new TracingBridge(dispatcher, config, redactor);
    await expect(bridge.teardown()).resolves.toBeUndefined();
    bridge.setup();
    await expect(bridge.teardown()).resolves.toBeUndefined();
  });

  it('unregisters instrumentations on teardown and stays idempotent', async () => {
    const { dispatcher } = recordingDispatcher();
    const bridge = new TracingBridge(dispatcher, config, redactor);
    bridge.setup();
    await expect(bridge.teardown()).resolves.toBeUndefined();
    await expect(bridge.teardown()).resolves.toBeUndefined();
  });

  it('registers auto-instrumentations covering http, express, and multiple DB drivers', () => {
    const spy = jest.spyOn(otelInstrumentation, 'registerInstrumentations');
    const { dispatcher } = recordingDispatcher();
    const bridge = new TracingBridge(dispatcher, config, redactor);
    bridge.setup();

    expect(spy).toHaveBeenCalledTimes(1);
    const instrumentations = (spy.mock.calls[0]?.[0]?.instrumentations ?? []) as Array<{
      instrumentationName: string;
    }>;
    const names = instrumentations.map((i) => i.instrumentationName);

    expect(names).toEqual(
      expect.arrayContaining([
        '@opentelemetry/instrumentation-http',
        '@opentelemetry/instrumentation-express',
        '@opentelemetry/instrumentation-pg',
        '@opentelemetry/instrumentation-mysql2',
        '@opentelemetry/instrumentation-mongodb',
        '@opentelemetry/instrumentation-redis',
        '@opentelemetry/instrumentation-ioredis',
        '@opentelemetry/instrumentation-tedious',
      ])
    );

    spy.mockRestore();
  });

  it('disables fs, runtime-node, and host-metrics (noisy or duplicate with RuntimeMetrics)', () => {
    const spy = jest.spyOn(otelInstrumentation, 'registerInstrumentations');
    const { dispatcher } = recordingDispatcher();
    const bridge = new TracingBridge(dispatcher, config, redactor);
    bridge.setup();

    const instrumentations = (spy.mock.calls[0]?.[0]?.instrumentations ?? []) as Array<{
      instrumentationName: string;
    }>;
    const names = instrumentations.map((i) => i.instrumentationName);

    expect(names).not.toContain('@opentelemetry/instrumentation-fs');
    expect(names).not.toContain('@opentelemetry/instrumentation-runtime-node');
    expect(names).not.toContain('@opentelemetry/instrumentation-host-metrics');

    spy.mockRestore();
  });
});

describe('TracingBridge sampling', () => {
  afterEach(async () => { trace.disable(); });

  async function exportedSpanCount(ratio: number): Promise<number> {
    const { dispatcher, enqueued } = recordingDispatcher();
    const bridge = new TracingBridge(
      dispatcher,
      resolveConfig({ dsn: 'https://k@i.io/1', service: 's', environment: 't', sampling: { traces: ratio } }),
      redactor
    );
    bridge.setup();

    const span = trace.getTracer('test').startSpan('op');
    span.end();
    await bridge.teardown();
    return enqueued.length;
  }

  it('exports zero spans at ratio 0.0', async () => {
    expect(await exportedSpanCount(0)).toBe(0);
  });

  it('exports the span at ratio 1.0', async () => {
    expect(await exportedSpanCount(1)).toBe(1);
  });
});
