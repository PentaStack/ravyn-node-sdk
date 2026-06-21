export interface BreakerOptions {
  /**
   * Consecutive failures before the circuit opens and deliveries pause.
   * @default 5
   */
  failureThreshold?: number;
  /**
   * Time in milliseconds the circuit stays open before retrying.
   * @default 60000
   */
  cooldownMs?: number;
}
