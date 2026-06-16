import { CircuitBreaker } from '../../src/delivery/circuit-breaker';
import { FakeClock } from '../support/fake-clock';

describe('CircuitBreaker', () => {
  it('starts in closed state and isOpen() returns false', () => {
    const clock = new FakeClock(0);
    const breaker = new CircuitBreaker(clock, 3, 60_000);
    expect(breaker.currentState).toBe('closed');
    expect(breaker.isOpen()).toBe(false);
  });

  it('opens after failureThreshold consecutive failures', () => {
    const clock = new FakeClock(0);
    const breaker = new CircuitBreaker(clock, 3, 60_000);
    breaker.recordFailure();
    breaker.recordFailure();
    expect(breaker.isOpen()).toBe(false);
    breaker.recordFailure();
    expect(breaker.isOpen()).toBe(true);
    expect(breaker.currentState).toBe('open');
  });

  it('transitions to half-open after cooldown elapses', () => {
    const clock = new FakeClock(0);
    const breaker = new CircuitBreaker(clock, 3, 60_000);
    breaker.recordFailure();
    breaker.recordFailure();
    breaker.recordFailure();
    expect(breaker.isOpen()).toBe(true);

    clock.advance(59_999);
    expect(breaker.isOpen()).toBe(true);

    clock.advance(1);
    expect(breaker.isOpen()).toBe(false);
    expect(breaker.currentState).toBe('half-open');
  });

  it('closes when a probe succeeds from half-open', () => {
    const clock = new FakeClock(0);
    const breaker = new CircuitBreaker(clock, 3, 60_000);
    breaker.recordFailure();
    breaker.recordFailure();
    breaker.recordFailure();
    clock.advance(60_000);
    breaker.isOpen();
    breaker.recordSuccess();
    expect(breaker.currentState).toBe('closed');
    expect(breaker.isOpen()).toBe(false);
  });

  it('re-opens when a probe fails from half-open', () => {
    const clock = new FakeClock(0);
    const breaker = new CircuitBreaker(clock, 3, 60_000);
    breaker.recordFailure();
    breaker.recordFailure();
    breaker.recordFailure();
    clock.advance(60_000);
    breaker.isOpen();
    breaker.recordFailure();
    expect(breaker.currentState).toBe('open');
    expect(breaker.isOpen()).toBe(true);
  });
});
