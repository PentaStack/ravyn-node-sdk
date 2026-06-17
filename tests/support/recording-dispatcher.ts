import { sdkMeta } from '../../src/constants/sdk-meta';
import { CircuitBreaker } from '../../src/delivery/circuit-breaker';
import { Compressor } from '../../src/delivery/compressor';
import { Dispatcher } from '../../src/delivery/dispatcher';
import { EventQueue } from '../../src/delivery/event-queue';
import { InMemoryExporter } from '../../src/delivery/in-memory-exporter';
import { RetryPolicy } from '../../src/delivery/retry-policy';
import { TelemetryEvent } from '../../src/model/telemetry-event';
import { FakeClock } from './fake-clock';
import { FixedRandomness } from './fixed-randomness';
import { testDiagnostics } from './fake-diagnostics';

export function recordingDispatcher(options: { throwOnEnqueue?: boolean } = {}): {
  dispatcher: Dispatcher;
  enqueued: TelemetryEvent[];
} {
  const queue = new EventQueue(100);
  const compressor = new Compressor();
  const exporter = new InMemoryExporter();
  const clock = new FakeClock(1000);
  const randomness = new FixedRandomness(0);
  const retryPolicy = new RetryPolicy(randomness, 0, 0, 0);
  const circuitBreaker = new CircuitBreaker(clock, 100, 60_000);
  const diagnostics = testDiagnostics();

  const dispatcher = new Dispatcher(
    queue,
    compressor,
    exporter,
    clock,
    sdkMeta,
    100,
    retryPolicy,
    circuitBreaker,
    diagnostics
  );

  const enqueued: TelemetryEvent[] = [];

  if (options.throwOnEnqueue === true) {
    jest.spyOn(dispatcher, 'enqueue').mockImplementation(() => {
      throw new Error('boom');
    });
  } else {
    jest.spyOn(dispatcher, 'enqueue').mockImplementation((event) => {
      enqueued.push(event);
    });
  }

  return { dispatcher, enqueued };
}
