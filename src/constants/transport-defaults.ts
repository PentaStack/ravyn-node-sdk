import { TransportConfig } from '../config/transport-config';

export const transportDefaults: TransportConfig = Object.freeze({
  maxBatchSize: 100,
  flushIntervalMs: 5000,
  maxQueueSize: 10_000,
});
