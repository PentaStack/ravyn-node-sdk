import { RetryConfig } from '../config/retry-config';

export const retryDefaults: RetryConfig = Object.freeze({
  baseDelayMs: 250,
  maxDelayMs: 30_000,
  maxAttempts: 5,
});
