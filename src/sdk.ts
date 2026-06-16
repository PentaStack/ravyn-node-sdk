import { ConsoleSource } from './capture/sources/console-source';
import { Sink } from './capture/sink';
import { SdkConfig } from './config/config';
import { sdkMeta } from './constants/sdk-meta';
import { Batcher } from './delivery/batcher';
import { Compressor } from './delivery/compressor';
import { Dispatcher } from './delivery/dispatcher';
import { EventQueue } from './delivery/event-queue';
import { Exporter } from './delivery/exporter';
import { HttpExporter } from './delivery/http-exporter';
import { Clock } from './foundation/clock';
import { guard, guardAsync } from './foundation/guard';
import { SystemClock } from './foundation/system-clock';
import { TelemetryEvent } from './model/telemetry-event';
import { Pipeline } from './processing/pipeline';

export class Sdk implements Sink {
  constructor(
    private readonly pipeline: Pipeline,
    private readonly dispatcher: Dispatcher
  ) {}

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
}

export function createSdk(
  config: SdkConfig,
  dependencies: { clock?: Clock; exporter?: Exporter } = {}
): Sdk {
  const clock = dependencies.clock ?? new SystemClock();
  const exporter = dependencies.exporter ?? new HttpExporter(config.dsn);
  const { maxBatchSize, flushIntervalMs, maxQueueSize } = config.transport;
  const queue = new EventQueue(maxQueueSize);
  const compressor = new Compressor();
  const dispatcher = new Dispatcher(queue, compressor, exporter, clock, sdkMeta, maxBatchSize);
  const batcher = new Batcher(maxBatchSize, flushIntervalMs, () => {
    void dispatcher.flushBatch();
  });
  dispatcher.bindBatcher(batcher);
  const pipeline = new Pipeline([]);
  const sdk = new Sdk(pipeline, dispatcher);
  const source = new ConsoleSource(
    sdk,
    clock,
    config.service,
    config.environment
  );
  source.install();
  return sdk;
}
