export interface RetryOptions {
  /**
   * Initial backoff in milliseconds before the first retry.
   * @default 250
   */
  baseDelayMs?: number;
  /**
   * Maximum backoff in milliseconds between retries.
   * @default 30000
   */
  maxDelayMs?: number;
  /**
   * Maximum delivery attempts before an event is dropped.
   * @default 5
   */
  maxAttempts?: number;
}
