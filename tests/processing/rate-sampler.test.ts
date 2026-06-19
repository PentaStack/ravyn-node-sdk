import { RateSampler } from '../../src/processing/rate-sampler';
import { Randomness } from '../../src/foundation/randomness';
import { TelemetryEvent } from '../../src/model/telemetry-event';
import { FixedRandomness } from '../support/fixed-randomness';

const logEvent: TelemetryEvent = {
  kind: 'log',
  timestamp: 1,
  context: { service: 's', environment: 'e' },
};

describe('RateSampler', () => {
  it('keeps the event at rate 1 without calling Randomness', () => {
    let calls = 0;
    const spy: Randomness = {
      next: () => {
        calls += 1;
        return 0;
      },
      bytes: (count) => Buffer.alloc(count),
    };

    expect(new RateSampler(spy, 1).process(logEvent)).toBe(logEvent);
    expect(calls).toBe(0);
  });

  it('drops every event at rate 0', () => {
    expect(new RateSampler(new FixedRandomness(0), 0).process(logEvent)).toBeNull();
  });

  it('keeps below the threshold and drops at or above it at rate 0.5', () => {
    expect(new RateSampler(new FixedRandomness(0.4), 0.5).process(logEvent)).toBe(logEvent);
    expect(new RateSampler(new FixedRandomness(0.6), 0.5).process(logEvent)).toBeNull();
    expect(new RateSampler(new FixedRandomness(0.5), 0.5).process(logEvent)).toBeNull();
  });

  it('returns the same event reference when kept', () => {
    expect(new RateSampler(new FixedRandomness(0), 0.5).process(logEvent)).toBe(logEvent);
  });
});
