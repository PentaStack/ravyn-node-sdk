import { guardAsync } from '../foundation/guard';
import { Clock } from '../foundation/clock';
import { Envelope } from '../model/envelope';
import { SdkMeta } from '../model/sdk-meta';
import { TelemetryEvent } from '../model/telemetry-event';
import { Batcher } from './batcher';
import { CircuitBreaker } from './circuit-breaker';
import { Compressor } from './compressor';
import { EventQueue } from './event-queue';
import { Exporter } from './exporter';
import { RetryPolicy } from './retry-policy';

export class Dispatcher {
  private batcher: Batcher | undefined;

  constructor(
    private readonly queue: EventQueue,
    private readonly compressor: Compressor,
    private readonly exporter: Exporter,
    private readonly clock: Clock,
    private readonly meta: SdkMeta,
    private readonly maxBatchSize: number,
    private readonly retryPolicy: RetryPolicy,
    private readonly breaker: CircuitBreaker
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
    if (this.breaker.isOpen()) {
      this.queue.requeueFront(events);
      return;
    }
    const envelope: Envelope = {
      sentAt: this.clock.now(),
      sdk: this.meta,
      events,
    };
    const payload = await guardAsync(() => this.compressor.compress(envelope));
    if (payload === undefined) {
      this.queue.requeueFront(events);
      return;
    }
    let attempt = 0;
    for (;;) {
      const result = await guardAsync(() => this.exporter.export(payload));
      if (result === undefined) {
        this.breaker.recordFailure();
        this.queue.requeueFront(events);
        return;
      }
      if (result.ok) {
        this.breaker.recordSuccess();
        return;
      }
      if (this.retryPolicy.shouldRetry(attempt)) {
        const delay = this.retryPolicy.delayMs(attempt);
        await new Promise<void>((resolve) => setTimeout(resolve, delay));
        attempt += 1;
      } else {
        this.breaker.recordFailure();
        this.queue.requeueFront(events);
        return;
      }
    }
  }

  async flush(): Promise<void> {
    this.batcher?.clear();
    while (!this.queue.isEmpty && !this.breaker.isOpen()) {
      await this.flushBatch();
    }
  }
}
