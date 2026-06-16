import { sdkMeta } from '../../src/constants/sdk-meta';
import { Batcher } from '../../src/delivery/batcher';
import { CircuitBreaker } from '../../src/delivery/circuit-breaker';
import { Compressor } from '../../src/delivery/compressor';
import { Dispatcher } from '../../src/delivery/dispatcher';
import { EventQueue } from '../../src/delivery/event-queue';
import { Exporter, ExportResult } from '../../src/delivery/exporter';
import { InMemoryExporter } from '../../src/delivery/in-memory-exporter';
import { RetryPolicy } from '../../src/delivery/retry-policy';
import { TelemetryEvent } from '../../src/model/telemetry-event';
import { FakeClock } from '../support/fake-clock';
import { FixedRandomness } from '../support/fixed-randomness';
import { decodePayload } from '../support/decode-payload';
import { testDiagnostics } from '../support/test-diagnostics';

function event(timestamp: number): TelemetryEvent {
  return {
    kind: 'log',
    timestamp,
    context: { service: 'checkout', environment: 'test' },
  };
}

function makeRetryPolicy(maxAttempts = 0): RetryPolicy {
  return new RetryPolicy(new FixedRandomness(0), 0, 0, maxAttempts);
}

function makeBreaker(failureThreshold = 100): CircuitBreaker {
  return new CircuitBreaker(new FakeClock(0), failureThreshold, 60_000);
}

function wire(
  maxBatchSize: number,
  flushIntervalMs: number,
  exporter: Exporter,
  retryPolicy: RetryPolicy = makeRetryPolicy(),
  breaker: CircuitBreaker = makeBreaker()
): Dispatcher {
  const queue = new EventQueue(100);
  const dispatcher = new Dispatcher(
    queue,
    new Compressor(),
    exporter,
    new FakeClock(1000),
    sdkMeta,
    maxBatchSize,
    retryPolicy,
    breaker,
    testDiagnostics()
  );
  const batcher = new Batcher(maxBatchSize, flushIntervalMs, () => {
    void dispatcher.flushBatch();
  });
  dispatcher.bindBatcher(batcher);
  return dispatcher;
}

async function waitForPayloads(exporter: InMemoryExporter, count: number): Promise<void> {
  for (let i = 0; i < 200 && exporter.payloads.length < count; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
}

describe('Dispatcher', () => {
  it('assembles one envelope from the batch with sentAt from the clock', async () => {
    const exporter = new InMemoryExporter();
    const dispatcher = wire(100, 5000, exporter);

    dispatcher.enqueue(event(1));
    dispatcher.enqueue(event(2));
    await dispatcher.flush();

    expect(exporter.payloads).toHaveLength(1);
    const payload = exporter.payloads[0];
    if (payload === undefined) { throw new Error('expected a stored payload'); }
    const decoded = await decodePayload(payload);
    expect(decoded).toEqual({ sentAt: 1000, sdk: sdkMeta, events: [event(1), event(2)] });

    await dispatcher.flush();
    expect(exporter.payloads).toHaveLength(1);
  });

  it('exports automatically once the batch size is reached without an explicit flush', async () => {
    const exporter = new InMemoryExporter();
    const dispatcher = wire(2, 5000, exporter);

    dispatcher.enqueue(event(1));
    dispatcher.enqueue(event(2));
    await waitForPayloads(exporter, 1);

    expect(exporter.payloads).toHaveLength(1);
    const payload = exporter.payloads[0];
    if (payload === undefined) { throw new Error('expected a stored payload'); }
    const decoded = await decodePayload(payload);
    expect(decoded).toEqual({ sentAt: 1000, sdk: sdkMeta, events: [event(1), event(2)] });
  });

  it('re-queues the batch at the front when the breaker is open', async () => {
    const clock = new FakeClock(0);
    const breaker = new CircuitBreaker(clock, 1, 60_000);
    const retryPolicy = makeRetryPolicy(0);
    const queue = new EventQueue(100);
    const alwaysFail: Exporter = {
      export: async (): Promise<ExportResult> => ({ ok: false }),
    };
    const dispatcher = new Dispatcher(
      queue,
      new Compressor(),
      alwaysFail,
      clock,
      sdkMeta,
      10,
      retryPolicy,
      breaker,
      testDiagnostics()
    );

    queue.enqueue(event(1));
    jest.useFakeTimers();
    const p1 = dispatcher.flushBatch();
    await jest.runAllTimersAsync();
    await p1;
    jest.useRealTimers();

    expect(breaker.currentState).toBe('open');
    expect(queue.size).toBe(1);

    queue.enqueue(event(2));
    queue.enqueue(event(3));
    jest.useFakeTimers();
    const p2 = dispatcher.flushBatch();
    await jest.runAllTimersAsync();
    await p2;
    jest.useRealTimers();

    expect(queue.size).toBe(3);
    const remaining = queue.dequeueBatch(10);
    expect(remaining.map((e) => e.timestamp)).toEqual([1, 2, 3]);
  });

  it('preserves the trip-causing batch in the queue (no silent loss on breaker trip)', async () => {
    const clock = new FakeClock(0);
    const breaker = new CircuitBreaker(clock, 1, 60_000);
    const retryPolicy = makeRetryPolicy(0);
    const queue = new EventQueue(100);
    const alwaysFail: Exporter = {
      export: async (): Promise<ExportResult> => ({ ok: false }),
    };
    const dispatcher = new Dispatcher(
      queue,
      new Compressor(),
      alwaysFail,
      clock,
      sdkMeta,
      10,
      retryPolicy,
      breaker,
      testDiagnostics()
    );

    queue.enqueue(event(42));
    jest.useFakeTimers();
    const p = dispatcher.flushBatch();
    await jest.runAllTimersAsync();
    await p;
    jest.useRealTimers();

    expect(breaker.currentState).toBe('open');
    expect(queue.size).toBe(1);
    const preserved = queue.dequeueBatch(1);
    expect(preserved[0]?.timestamp).toBe(42);
  });

  it('shutdown drains past an open breaker, but flush() does not', async () => {
    const clock = new FakeClock(0);
    const breaker = new CircuitBreaker(clock, 1, 60_000);
    const exporter = new InMemoryExporter();
    const queue = new EventQueue(100);
    const dispatcher = new Dispatcher(
      queue,
      new Compressor(),
      exporter,
      clock,
      sdkMeta,
      10,
      makeRetryPolicy(0),
      breaker,
      testDiagnostics()
    );

    breaker.recordFailure();
    expect(breaker.isOpen()).toBe(true);
    queue.enqueue(event(1));

    await dispatcher.flush();
    expect(exporter.payloads).toHaveLength(0);
    expect(queue.size).toBe(1);

    await dispatcher.drainForShutdown();
    expect(exporter.payloads).toHaveLength(1);
    expect(queue.size).toBe(0);
  });

  it('retries on failure and succeeds on a later attempt', async () => {
    let callCount = 0;
    const eventuallyOk: Exporter = {
      export: async (): Promise<ExportResult> => {
        callCount += 1;
        return { ok: callCount >= 3 };
      },
    };
    const retryPolicy = new RetryPolicy(new FixedRandomness(0), 0, 0, 5);
    const breaker = new CircuitBreaker(new FakeClock(0), 10, 60_000);
    const dispatcher = wire(10, 5000, eventuallyOk, retryPolicy, breaker);

    dispatcher.enqueue(event(1));
    await dispatcher.flushBatch();

    expect(callCount).toBe(3);
    expect(breaker.currentState).toBe('closed');
  });

  it('trips the breaker after retries are exhausted', async () => {
    const alwaysFail: Exporter = { export: async (): Promise<ExportResult> => ({ ok: false }) };
    const retryPolicy = new RetryPolicy(new FixedRandomness(0), 0, 0, 2);
    const breaker = new CircuitBreaker(new FakeClock(0), 1, 60_000);
    const dispatcher = wire(10, 5000, alwaysFail, retryPolicy, breaker);

    dispatcher.enqueue(event(1));
    await dispatcher.flushBatch();

    expect(breaker.currentState).toBe('open');
  });
});
