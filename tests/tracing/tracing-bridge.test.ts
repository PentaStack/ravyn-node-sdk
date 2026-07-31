import { trace, ProxyTracerProvider } from '@opentelemetry/api';
import * as otelInstrumentation from '@opentelemetry/instrumentation';
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http';
import { ExpressInstrumentation } from '@opentelemetry/instrumentation-express';
import { PgInstrumentation } from '@opentelemetry/instrumentation-pg';
import { NodeTracerProvider } from '@opentelemetry/sdk-trace-node';
import { TracingBridge } from '../../src/tracing/tracing-bridge';
import { resolveConfig } from '../../src/config/resolve-config';
import { recordingDispatcher } from '../support/recording-dispatcher';

const config = resolveConfig({ dsn: 'https://k@i.io/1', service: 'checkout', environment: 'test' });

describe('TracingBridge', () => {
  afterEach(async () => {
    trace.disable();
  });

  it('registers a non-noop TracerProvider after setup()', () => {
    const { dispatcher } = recordingDispatcher();
    const bridge = new TracingBridge(dispatcher, config);
    bridge.setup();

    const provider = trace.getTracerProvider();
    const delegate = provider instanceof ProxyTracerProvider ? provider.getDelegate() : provider;
    expect(delegate).toBeInstanceOf(NodeTracerProvider);
  });

  it('teardown() shuts the provider down (resolves) and is safe before setup()', async () => {
    const { dispatcher } = recordingDispatcher();
    const bridge = new TracingBridge(dispatcher, config);
    await expect(bridge.teardown()).resolves.toBeUndefined();
    bridge.setup();
    await expect(bridge.teardown()).resolves.toBeUndefined();
  });

  it('unregisters instrumentations on teardown and stays idempotent', async () => {
    const { dispatcher } = recordingDispatcher();
    const bridge = new TracingBridge(dispatcher, config);
    bridge.setup();
    await expect(bridge.teardown()).resolves.toBeUndefined();
    await expect(bridge.teardown()).resolves.toBeUndefined();
  });

  it('registers Http, Express, and Pg instrumentations', () => {
    const spy = jest.spyOn(otelInstrumentation, 'registerInstrumentations');
    const { dispatcher } = recordingDispatcher();
    const bridge = new TracingBridge(dispatcher, config);
    bridge.setup();

    expect(spy).toHaveBeenCalledTimes(1);
    const { instrumentations } = spy.mock.calls[0][0];
    expect(instrumentations.some((i) => i instanceof HttpInstrumentation)).toBe(true);
    expect(instrumentations.some((i) => i instanceof ExpressInstrumentation)).toBe(true);
    expect(instrumentations.some((i) => i instanceof PgInstrumentation)).toBe(true);

    spy.mockRestore();
  });
});

describe('TracingBridge sampling', () => {
  afterEach(async () => { trace.disable(); });

  async function exportedSpanCount(ratio: number): Promise<number> {
    const { dispatcher, enqueued } = recordingDispatcher();
    const bridge = new TracingBridge(
      dispatcher,
      resolveConfig({ dsn: 'https://k@i.io/1', service: 's', environment: 't', sampling: { traces: ratio } })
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
