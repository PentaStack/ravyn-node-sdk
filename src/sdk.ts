import { ConsoleSource } from './capture/sources/console-source';
import { GlobalErrorHooks } from './capture/errors/global-error-hooks';
import { toErrorEvent } from './capture/errors/to-error-event';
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
import { Diagnostics } from './foundation/diagnostics';
import { guard, guardAsync } from './foundation/guard';
import { Lifecycle } from './foundation/lifecycle';
import { NodeProcessErrors } from './foundation/node-process-errors';
import { NodeProcessExit } from './foundation/node-process-exit';
import { NodeProcessSignals } from './foundation/node-process-signals';
import { ProcessErrors } from './foundation/process-errors';
import { ProcessExit } from './foundation/process-exit';
import { ProcessSignals } from './foundation/process-signals';
import { Randomness } from './foundation/randomness';
import { SystemClock } from './foundation/system-clock';
import { SystemRandomness } from './foundation/system-randomness';
import { EventContext } from './model/event-context';
import { TelemetryEvent } from './model/telemetry-event';
import { Pipeline } from './processing/pipeline';

export class Sdk implements Sink {
  private lifecycle: Lifecycle | undefined;

  constructor(
    private readonly pipeline: Pipeline,
    private readonly dispatcher: Dispatcher,
    private readonly diagnostics: Diagnostics,
    private readonly clock: Clock,
    private readonly context: EventContext
  ) {}

  bindLifecycle(lifecycle: Lifecycle): void {
    this.lifecycle = lifecycle;
  }

  captureException(error: unknown): void {
    guard(
      () => this.emit(toErrorEvent(error, false, this.clock, this.context)),
      (fault) => this.diagnostics.record(fault)
    );
  }

  emit(event: TelemetryEvent): void {
    guard(
      () => {
        const processed = this.pipeline.run(event);
        if (processed === null) {
          return;
        }
        this.dispatcher.enqueue(processed);
      },
      (error) => this.diagnostics.record(error)
    );
  }

  async deliver(): Promise<void> {
    await guardAsync(
      () => this.dispatcher.flush(),
      (error) => this.diagnostics.record(error)
    );
  }

  async shutdown(): Promise<void> {
    await guardAsync(
      () => this.lifecycle?.shutdown() ?? Promise.resolve(),
      (error) => this.diagnostics.record(error)
    );
  }
}

export function createSdk(
  config: SdkConfig,
  dependencies: {
    clock?: Clock;
    exporter?: Exporter;
    randomness?: Randomness;
    signals?: ProcessSignals;
    processErrors?: ProcessErrors;
    processExit?: ProcessExit;
    diagnostics?: Diagnostics;
  } = {}
): Sdk {
  const clock = dependencies.clock ?? new SystemClock();
  const exporter = dependencies.exporter ?? new HttpExporter(config.dsn);
  const randomness = dependencies.randomness ?? new SystemRandomness();
  const registrar = dependencies.signals ?? new NodeProcessSignals();
  const processErrors = dependencies.processErrors ?? new NodeProcessErrors();
  const processExit = dependencies.processExit ?? new NodeProcessExit();
  const writeStderr = process.stderr.write.bind(process.stderr);
  const diagnostics =
    dependencies.diagnostics ??
    new Diagnostics(config.debug, (line) => void writeStderr(line), [
      config.dsn.publicKey,
      config.dsn.endpoint,
    ]);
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
    circuitBreaker,
    diagnostics
  );
  const batcher = new Batcher(maxBatchSize, flushIntervalMs, () => {
    void dispatcher.flushBatch();
  });
  dispatcher.bindBatcher(batcher);
  const pipeline = new Pipeline([]);
  const context: EventContext = { service: config.service, environment: config.environment };
  const sdk = new Sdk(pipeline, dispatcher, diagnostics, clock, context);
  const source = new ConsoleSource(sdk, clock, config.service, config.environment, diagnostics);
  source.install();
  const hooks = new GlobalErrorHooks(
    sdk,
    clock,
    context,
    () => dispatcher.drainForShutdown(),
    processErrors,
    processExit,
    diagnostics
  );
  hooks.install();
  const lifecycle = new Lifecycle(
    ['SIGTERM', 'SIGINT'],
    registrar,
    () => dispatcher.drainForShutdown(),
    shutdownTimeoutMs,
    () => source.dispose(),
    () => batcher.stop(),
    diagnostics
  );
  sdk.bindLifecycle(lifecycle);
  lifecycle.install();
  return sdk;
}
