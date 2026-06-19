import { ConfigError } from './config-error';
import { SamplingOptions } from './sampling-options';
import { TransportOptions } from './transport-options';
import { RetryOptions } from './retry-options';
import { BreakerOptions } from './breaker-options';
import { MetricsOptions } from './metrics-options';

export class OptionsValidator {
  private readonly errors: string[] = [];

  validateSampling(sampling: SamplingOptions | undefined): this {
    return this.requireRatio('sampling.traces', sampling?.traces).requireRatio(
      'sampling.rate',
      sampling?.rate
    );
  }

  validateTransport(transport: TransportOptions | undefined): this {
    return this.requirePositive(
      'transport.maxBatchSize',
      transport?.maxBatchSize
    )
      .requirePositive('transport.flushIntervalMs', transport?.flushIntervalMs)
      .requirePositive('transport.maxQueueSize', transport?.maxQueueSize)
      .requirePositive(
        'transport.shutdownTimeoutMs',
        transport?.shutdownTimeoutMs
      )
      .validateRetry(transport?.retry)
      .validateBreaker(transport?.breaker);
  }

  validateMetrics(metrics: MetricsOptions | undefined): this {
    return this.requirePositive('metrics.intervalMs', metrics?.intervalMs);
  }

  throwIfInvalid(): void {
    if (this.errors.length > 0) {
      throw new ConfigError(this.errors.join('; '));
    }
  }

  private validateRetry(retry: RetryOptions | undefined): this {
    return this.requirePositive(
      'transport.retry.baseDelayMs',
      retry?.baseDelayMs
    )
      .requirePositive('transport.retry.maxDelayMs', retry?.maxDelayMs)
      .requireNonNegative('transport.retry.maxAttempts', retry?.maxAttempts);
  }

  private validateBreaker(breaker: BreakerOptions | undefined): this {
    return this.requirePositive(
      'transport.breaker.failureThreshold',
      breaker?.failureThreshold
    ).requirePositive('transport.breaker.cooldownMs', breaker?.cooldownMs);
  }

  private requireRatio(name: string, value: number | undefined): this {
    if (
      value !== undefined &&
      (!Number.isFinite(value) || value < 0 || value > 1)
    ) {
      this.errors.push(`${name} must be between 0 and 1`);
    }
    return this;
  }

  private requirePositive(name: string, value: number | undefined): this {
    if (value !== undefined && (!Number.isFinite(value) || value <= 0)) {
      this.errors.push(`${name} must be a positive number`);
    }
    return this;
  }

  private requireNonNegative(name: string, value: number | undefined): this {
    if (value !== undefined && (!Number.isFinite(value) || value < 0)) {
      this.errors.push(`${name} must not be negative`);
    }
    return this;
  }
}
