import { BreakerConfig } from '../config/breaker-config';
import { RetryConfig } from '../config/retry-config';
import { TransportConfig } from '../config/transport-config';

const TRANSPORT: Omit<TransportConfig, 'retry' | 'breaker'> = Object.freeze({
  maxBatchSize: 100,
  flushIntervalMs: 5000,
  maxQueueSize: 10_000,
  shutdownTimeoutMs: 5000,
});

const RETRY: RetryConfig = Object.freeze({
  baseDelayMs: 250,
  maxDelayMs: 30_000,
  maxAttempts: 5,
});

const BREAKER: BreakerConfig = Object.freeze({
  failureThreshold: 5,
  cooldownMs: 60_000,
});

const METRICS = Object.freeze({
  ENABLED: true,
  INTERVAL_MS: 60_000,
});

const TRACING = Object.freeze({
  ENABLED: true,
});

const REDACTION: readonly string[] = Object.freeze([
  'password',
  'passwd',
  'token',
  'access-token',
  'refresh-token',
  'secret',
  'client-secret',
  'authorization',
  'cookie',
  'set-cookie',
  'apikey',
  'api-key',
  'x-api-key',
]);

export const defaults = Object.freeze({
  SERVICE: 'unknown-service',
  ENVIRONMENT: 'production',
  ENABLED: true,
  DEBUG: false,
  SAMPLING: Object.freeze({ RATE: 1 }),
  TRACING,
  METRICS,
  TRANSPORT,
  RETRY,
  BREAKER,
  REDACTION,
});
