import { Randomness } from '../foundation/randomness';

export class RetryPolicy {
  constructor(
    private readonly randomness: Randomness,
    private readonly baseDelayMs: number,
    private readonly maxDelayMs: number,
    private readonly maxAttempts: number
  ) {}

  shouldRetry(attempt: number): boolean {
    return attempt < this.maxAttempts;
  }

  delayMs(attempt: number): number {
    const exponential = this.baseDelayMs * 2 ** attempt;
    const capped = Math.min(exponential, this.maxDelayMs);
    return capped * (0.5 + this.randomness.next() * 0.5);
  }
}
