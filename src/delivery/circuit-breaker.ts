import { Clock } from '../foundation/clock';
import { CircuitBreakerState } from './circuit-breaker-state';

export class CircuitBreaker {
  private state: CircuitBreakerState = 'closed';
  private failureCount = 0;
  private openedAt = 0;

  constructor(
    private readonly clock: Clock,
    private readonly failureThreshold: number,
    private readonly cooldownMs: number
  ) {}

  get currentState(): CircuitBreakerState {
    return this.state;
  }

  isOpen(): boolean {
    if (this.state === 'open') {
      if (this.clock.now() - this.openedAt >= this.cooldownMs) {
        this.state = 'half-open';
        return false;
      }
      return true;
    }
    return false;
  }

  recordSuccess(): void {
    this.failureCount = 0;
    this.state = 'closed';
  }

  recordFailure(): void {
    if (this.state === 'half-open') {
      this.trip();
      return;
    }
    this.failureCount += 1;
    if (this.failureCount >= this.failureThreshold) {
      this.trip();
    }
  }

  private trip(): void {
    this.state = 'open';
    this.openedAt = this.clock.now();
  }
}
