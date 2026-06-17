import { context, propagation, trace } from '@opentelemetry/api';
import { resolveConfig } from '../../src/config/resolve-config';
import { createSdk, Sdk } from '../../src/sdk';
import { InMemoryExporter } from '../../src/delivery/in-memory-exporter';
import { FakeClock } from '../support/fake-clock';
import { FixedRandomness } from '../support/fixed-randomness';
import { FakeProcessSignals } from '../support/fake-process-signals';
import { FakeProcessErrors } from '../support/fake-process-errors';
import { FakeProcessExit } from '../support/fake-process-exit';
import { decodePayload } from '../support/decode-payload';

interface DecodedEvent {
  kind: string;
  name?: string;
  startTime?: number;
  endTime?: number;
  context: { traceId?: string };
}

interface DecodedEnvelope {
  events: DecodedEvent[];
}

function isDecodedEnvelope(value: unknown): value is DecodedEnvelope {
  if (typeof value !== 'object' || value === null || !('events' in value)) {
    return false;
  }
  const { events }: { events: unknown } = value;
  return Array.isArray(events);
}

function buildSdk(exporter: InMemoryExporter): Sdk {
  return createSdk(
    resolveConfig({ dsn: 'https://key@ingest.pentastack.io/1', service: 'checkout', environment: 'test' }),
    {
      clock: new FakeClock(1000),
      exporter,
      randomness: new FixedRandomness(1),
      signals: new FakeProcessSignals(),
      processErrors: new FakeProcessErrors(),
      processExit: new FakeProcessExit(),
    }
  );
}

async function collectEvents(exporter: InMemoryExporter): Promise<DecodedEvent[]> {
  const decoded = await Promise.all(exporter.payloads.map((p) => decodePayload(p)));
  return decoded.filter(isDecodedEnvelope).flatMap((d) => d.events);
}

describe('traces E2E', () => {
  let originalConsoleLog: typeof console.log;
  let originalStdoutWrite: typeof process.stdout.write;

  beforeEach(() => {
    originalConsoleLog = console.log;
    originalStdoutWrite = process.stdout.write;
  });

  afterEach(() => {
    console.log = originalConsoleLog;
    process.stdout.write = originalStdoutWrite;
    jest.restoreAllMocks();
    trace.disable();
  });

  it('a log emitted inside an active span shares the exported span traceId', async () => {
    const exporter = new InMemoryExporter();
    const sdk = buildSdk(exporter);

    const span = trace.getTracer('test').startSpan('GET /');
    context.with(trace.setSpan(context.active(), span), () => {
      console.log('hello from inside the span');
    });
    span.end();
    await sdk.shutdown();

    const events = await collectEvents(exporter);
    const logs = events.filter((e) => e.kind === 'log');
    const spans = events.filter((e) => e.kind === 'span');

    expect(logs.length).toBeGreaterThan(0);
    expect(spans.length).toBeGreaterThan(0);

    const logTraceId = logs[0]?.context.traceId;
    expect(logTraceId).toMatch(/^[a-f0-9]{32}$/);
    expect(logTraceId).not.toMatch(/^0{32}$/);
    expect(spans.some((s) => s.context.traceId === logTraceId)).toBe(true);

    const exportedSpan = spans.find((s) => s.context.traceId === logTraceId);
    expect(exportedSpan?.name).toBe('GET /');
    expect(exportedSpan?.startTime).toBeLessThan(exportedSpan?.endTime ?? 0);
  });

  it('adopts the traceId from an incoming W3C traceparent header', async () => {
    const exporter = new InMemoryExporter();
    const sdk = buildSdk(exporter);
    const parentTraceId = '0af7651916cd43dd8448eb211c80319c';
    const traceparent = `00-${parentTraceId}-b7ad6b7169203331-01`;

    const parentContext = propagation.extract(context.active(), { traceparent });
    const span = trace.getTracer('test').startSpan('GET /', undefined, parentContext);
    expect(span.spanContext().traceId).toBe(parentTraceId);
    span.end();
    await sdk.shutdown();

    const spans = (await collectEvents(exporter)).filter((e) => e.kind === 'span');
    expect(spans.some((s) => s.context.traceId === parentTraceId)).toBe(true);
  });
});
