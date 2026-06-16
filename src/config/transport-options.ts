import { RetryOptions } from './retry-options';
import { BreakerOptions } from './breaker-options';

export interface TransportOptions {
  maxBatchSize?: number;
  flushIntervalMs?: number;
  maxQueueSize?: number;
  retry?: RetryOptions;
  breaker?: BreakerOptions;
}
