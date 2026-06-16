import { guardAsync } from '../foundation/guard';
import { Clock } from '../foundation/clock';
import { Envelope } from '../model/envelope';
import { SdkMeta } from '../model/sdk-meta';
import { TelemetryEvent } from '../model/telemetry-event';
import { Batcher } from './batcher';
import { Compressor } from './compressor';
import { EventQueue } from './event-queue';
import { Exporter } from './exporter';

export class Dispatcher {
  private batcher: Batcher | undefined;

  constructor(
    private readonly queue: EventQueue,
    private readonly compressor: Compressor,
    private readonly exporter: Exporter,
    private readonly clock: Clock,
    private readonly meta: SdkMeta,
    private readonly maxBatchSize: number
  ) {}

  bindBatcher(batcher: Batcher): void {
    this.batcher = batcher;
  }

  enqueue(event: TelemetryEvent): void {
    this.queue.enqueue(event);
    this.batcher?.add();
  }

  async flushBatch(): Promise<void> {
    this.batcher?.clear();
    const events = this.queue.dequeueBatch(this.maxBatchSize);
    if (events.length === 0) {
      return;
    }
    const envelope: Envelope = {
      sentAt: this.clock.now(),
      sdk: this.meta,
      events,
    };
    const payload = await guardAsync(() => this.compressor.compress(envelope));
    if (payload === undefined) {
      return;
    }
    await guardAsync(() => this.exporter.export(payload));
  }

  async flush(): Promise<void> {
    this.batcher?.clear();
    while (!this.queue.isEmpty) {
      await this.flushBatch();
    }
  }
}
