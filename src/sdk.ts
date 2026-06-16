import { ConsoleSource } from './capture/sources/console-source';
import { Sink } from './capture/sink';
import { SdkConfig } from './config/config';
import { sdkMeta } from './constants/sdk-meta';
import { Batcher } from './delivery/batcher';
import { CircuitBreaker } from './delivery/circuit-breaker';
import { Compressor } from './delivery/compressor';
import { Dispatcher } from './delivery/dispatcher';
import { EventQueue } from './delivery/event-queue';
import { Exporter } from './delivery/exporter';
import { HttpExporter } from './delivery/http-exporter';
import { RetryPolicy } from './delivery/retry-policy';
import { Clock } from './foundation/clock';
import { guard, guardAsync } from './foundation/guard';
import { Lifecycle } from './foundation/lifecycle';
import { NodeProcessSignals } from './foundation/node-process-signals';
import { ProcessSignals } from './foundation/process-signals';
import { Randomness } from './foundation/randomness';
import { SystemClock } from './foundation/system-clock';
import { SystemRandomness } from './foundation/system-randomness';
import { TelemetryEvent } from './model/telemetry-event';
import { Pipeline } from './processing/pipeline';

export class Sdk implements Sink {
  private lifecycle: Lifecycle | undefined;

  constructor(
    private readonly pipeline: Pipeline,
    private readonly dispatcher: Dispatcher
  ) {}

  bindLifecycle(lifecycle: Lifecycle): void {
    this.lifecycle = lifecycle;
  }

  emit(event: TelemetryEvent): void {
    guard(() => {
      const processed = this.pipeline.run(event);
      if (processed === null) {
        return;
      }
      this.dispatcher.enqueue(processed);
    });
  }

  async deliver(): Promise<void> {
    await guardAsync(() => this.dispatcher.flush());
  }

  async shutdown(): Promise<void> {
    await guardAsync(() => this.lifecycle?.shutdown() ?? Promise.resolve());
  }
}

export function createSdk(
  config: SdkConfig,
  dependencies: {
    clock?: Clock;
    exporter?: Exporter;
    randomness?: Randomness;
    signals?: ProcessSignals;
  } = {}
): Sdk {
  const clock = dependencies.clock ?? new SystemClock();
  const exporter = dependencies.exporter ?? new HttpExporter(config.dsn);
  const randomness = dependencies.randomness ?? new SystemRandomness();
  const registrar = dependencies.signals ?? new NodeProcessSignals();
  const { maxBatchSize, flushIntervalMs, maxQueueSize, shutdownTimeoutMs, retry, breaker } =
    config.transport;
  const queue = new EventQueue(maxQueueSize);
  const compressor = new Compressor();
  const retryPolicy = new RetryPolicy(
    randomness,
    retry.baseDelayMs,
    retry.maxDelayMs,
    retry.maxAttempts
  );
  const circuitBreaker = new CircuitBreaker(clock, breaker.failureThreshold, breaker.cooldownMs);
  const dispatcher = new Dispatcher(
    queue,
    compressor,
    exporter,
    clock,
    sdkMeta,
    maxBatchSize,
    retryPolicy,
    circuitBreaker
  );
  const batcher = new Batcher(maxBatchSize, flushIntervalMs, () => {
    void dispatcher.flushBatch();
  });
  dispatcher.bindBatcher(batcher);
  const pipeline = new Pipeline([]);
  const sdk = new Sdk(pipeline, dispatcher);
  const source = new ConsoleSource(sdk, clock, config.service, config.environment);
  source.install();
  const lifecycle = new Lifecycle(
    ['SIGTERM', 'SIGINT'],
    registrar,
    () => dispatcher.flush(),
    shutdownTimeoutMs,
    () => source.dispose(),
    () => batcher.stop()
  );
  sdk.bindLifecycle(lifecycle);
  lifecycle.install();
  return sdk;
}
