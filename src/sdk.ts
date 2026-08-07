import { context as otelContext } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import { ConsoleSource } from './capture/sources/console-source';
import { PinoSource } from './capture/sources/pino-source';
import { StdoutSource } from './capture/sources/stdout-source';
import { createWinstonSource, type WinstonSource } from './capture/sources/winston-source';
import { WriteGuard } from './capture/write-guard';
import { LogSource } from './capture/log-source';
import { GlobalErrorHooks } from './capture/errors/global-error-hooks';
import { toErrorEvent } from './capture/errors/to-error-event';
import { Sink } from './capture/sink';
import { detectEarlyLoad } from './foundation/load-order-guard';
import { SdkConfig } from './config/config';
import { defaults } from './constants/defaults';
import { sdkMeta } from './constants/sdk-meta';
import { Batcher } from './delivery/batcher';
import { CircuitBreaker } from './delivery/circuit-breaker';
import { Compressor } from './delivery/compressor';
import { Dispatcher } from './delivery/dispatcher';
import { EventQueue } from './delivery/event-queue';
import { Exporter } from './delivery/exporter';
import { HttpExporter } from './delivery/http-exporter';
import { UntracedExporter } from './tracing/untraced-exporter';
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
import { ContextAccessor } from './tracing/context-accessor';
import { TracingBridge } from './tracing/tracing-bridge';
import { MetricsBridge } from './metrics/metrics-bridge';
import { RuntimeMetrics } from './metrics/runtime-metrics';
import { AttributeRedactor } from './processing/attribute-redactor';
import { ContextEnricher } from './processing/context-enricher';
import { PiiRedactor } from './processing/pii-redactor';
import { RateSampler } from './processing/rate-sampler';

export class Sdk implements Sink {
  private lifecycle: Lifecycle | undefined;
  private pinoSource: PinoSource | undefined;
  private winstonSource: WinstonSource | undefined;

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

  bindSources(pinoSource: PinoSource | undefined, winstonSource: WinstonSource | undefined): void {
    this.pinoSource = pinoSource;
    this.winstonSource = winstonSource;
  }

  getPinoDestination(): PinoSource | undefined {
    return this.pinoSource;
  }

  getWinstonTransport(): WinstonSource | undefined {
    return this.winstonSource;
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

interface WinstonModule {
  add(transport: WinstonSource): unknown;
  remove(transport: WinstonSource): unknown;
}

function isWinstonModule(value: unknown): value is WinstonModule {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  if (!('add' in value) || !('remove' in value)) {
    return false;
  }
  const candidate: { add?: unknown } = value;
  return typeof candidate.add === 'function';
}

function loadWinston(): WinstonModule | undefined {
  if (typeof require === 'undefined') {
    return undefined;
  }
  return guard(() => {
    const loaded: unknown = require('winston');
    return isWinstonModule(loaded) ? loaded : undefined;
  });
}

function hasModule(cache: Record<string, unknown> | undefined, pattern: RegExp): boolean {
  return cache !== undefined && Object.keys(cache).some((key) => pattern.test(key));
}

function isPresent<T>(value: T | undefined): value is T {
  return value !== undefined;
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
  const exporter =
    dependencies.exporter ?? new UntracedExporter(new HttpExporter(config.dsn));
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
  const requireCache: Record<string, unknown> | undefined =
    typeof require !== 'undefined' ? require.cache : undefined;
  detectEarlyLoad(requireCache, diagnostics);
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
  const contextAccessor = new ContextAccessor();
  const contextEnricher = new ContextEnricher(
    contextAccessor,
    config.service,
    config.environment,
    config.release
  );
  const attributeRedactor = new AttributeRedactor(config.redact);
  const pipeline = new Pipeline([
    contextEnricher,
    new PiiRedactor(attributeRedactor),
    new RateSampler(randomness, config.sampleRate),
  ]);
  const context: EventContext = { service: config.service, environment: config.environment };
  const sdk = new Sdk(pipeline, dispatcher, diagnostics, clock, context);
  const writeGuard: WriteGuard = { active: false };
  otelContext.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
  const tracingBridge = (config.tracing?.enabled ?? defaults.TRACING.ENABLED)
    ? new TracingBridge(dispatcher, config, attributeRedactor)
    : undefined;
  tracingBridge?.setup();
  const metricsBridge = (config.metrics?.enabled ?? defaults.METRICS.ENABLED)
    ? new MetricsBridge(dispatcher, config, diagnostics, attributeRedactor)
    : undefined;
  const runtimeMetrics = metricsBridge !== undefined ? new RuntimeMetrics(metricsBridge.setup()) : undefined;
  runtimeMetrics?.install();
  const consoleSource = new ConsoleSource(sdk, clock, config.service, config.environment, diagnostics, writeGuard);
  consoleSource.install();
  const pinoSource = hasModule(requireCache, /[/\\]pino[/\\]/)
    ? new PinoSource(sdk, clock, config.service, config.environment, diagnostics)
    : undefined;
  const winstonSource = hasModule(requireCache, /[/\\]winston[/\\]/)
    ? createWinstonSource(sdk, clock, config.service, config.environment, diagnostics)
    : undefined;
  pinoSource?.install();
  winstonSource?.install();
  sdk.bindSources(pinoSource, winstonSource);
  if (winstonSource !== undefined) {
    const winstonModule = loadWinston();
    guard(
      () => winstonModule?.add(winstonSource),
      (fault) => diagnostics.record(fault)
    );
  }
  const stdoutSource = new StdoutSource(sdk, clock, config.service, config.environment, diagnostics, writeGuard);
  stdoutSource.install();
  const sources: LogSource[] = [consoleSource, pinoSource, winstonSource, stdoutSource].filter(isPresent);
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
    async () => {
      await tracingBridge?.teardown();
      await metricsBridge?.teardown();
      runtimeMetrics?.dispose();
      await dispatcher.drainForShutdown();
    },
    shutdownTimeoutMs,
    () => {
      for (const s of sources) s.dispose();
      if (winstonSource !== undefined) {
        const winstonModule = loadWinston();
        guard(
          () => winstonModule?.remove(winstonSource),
          (fault) => diagnostics.record(fault)
        );
      }
    },
    () => batcher.stop(),
    diagnostics
  );
  sdk.bindLifecycle(lifecycle);
  lifecycle.install();
  return sdk;
}
