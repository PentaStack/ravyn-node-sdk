import { RetryPolicy } from '../../src/delivery/retry-policy';
import { FixedRandomness } from '../support/fixed-randomness';

describe('RetryPolicy', () => {
  it('returns true for attempts below maxAttempts', () => {
    const policy = new RetryPolicy(new FixedRandomness(0), 250, 30_000, 3);
    expect(policy.shouldRetry(0)).toBe(true);
    expect(policy.shouldRetry(1)).toBe(true);
    expect(policy.shouldRetry(2)).toBe(true);
  });

  it('returns false at maxAttempts', () => {
    const policy = new RetryPolicy(new FixedRandomness(0), 250, 30_000, 3);
    expect(policy.shouldRetry(3)).toBe(false);
  });

  it('doubles base delay each attempt', () => {
    const policy = new RetryPolicy(new FixedRandomness(0), 250, 30_000, 5);
    expect(policy.delayMs(0)).toBe(125);
    expect(policy.delayMs(1)).toBe(250);
    expect(policy.delayMs(2)).toBe(500);
    expect(policy.delayMs(3)).toBe(1000);
  });

  it('caps delay at maxDelayMs', () => {
    const policy = new RetryPolicy(new FixedRandomness(0), 250, 1_000, 10);
    expect(policy.delayMs(8)).toBe(500);
  });

  it('applies jitter: r=1 gives full capped delay', () => {
    const policy = new RetryPolicy(new FixedRandomness(1), 250, 30_000, 5);
    expect(policy.delayMs(0)).toBe(250);
  });
});
