export interface MetricsOptions {
  /**
   * Export runtime metrics (event-loop lag, CPU, memory).
   * @default true
   */
  enabled?: boolean;
  /** Time in milliseconds between metric exports. */
  intervalMs?: number;
}
