import { RetryOptions } from './retry-options';
import { BreakerOptions } from './breaker-options';

export interface TransportOptions {
  /**
   * Maximum events per batch. A batch is flushed as soon as this many events
   * are queued, whichever comes first with `flushIntervalMs`.
   * @default 100
   */
  maxBatchSize?: number;
  /**
   * Time in milliseconds before a non-empty batch is flushed, whichever comes
   * first with `maxBatchSize`.
   * @default 5000
   */
  flushIntervalMs?: number;
  /**
   * Maximum events held in memory. Oldest events are dropped on overflow.
   * @default 10000
   */
  maxQueueSize?: number;
  /**
   * Time in milliseconds allowed for the final flush during shutdown.
   * @default 5000
   */
  shutdownTimeoutMs?: number;
  /** Retry tuning for failed deliveries. */
  retry?: RetryOptions;
  /** Circuit-breaker tuning for the exporter. */
  breaker?: BreakerOptions;
}
