export interface SamplingOptions {
  /**
   * Fraction of traces to sample, between 0 and 1.
   * @default 1
   */
  traces?: number;
  /**
   * Fraction of logs and errors to sample, between 0 and 1.
   * @default 1
   */
  rate?: number;
}
