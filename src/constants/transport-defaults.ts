import { TransportConfig } from '../config/transport-config';
import { retryDefaults } from './retry-defaults';
import { breakerDefaults } from './breaker-defaults';

export const transportDefaults: TransportConfig = Object.freeze({
  maxBatchSize: 100,
  flushIntervalMs: 5000,
  maxQueueSize: 10_000,
  shutdownTimeoutMs: 5000,
  retry: retryDefaults,
  breaker: breakerDefaults,
});
