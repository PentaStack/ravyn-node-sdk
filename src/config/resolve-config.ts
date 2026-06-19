import { SdkConfig } from './config';
import { Dsn } from './dsn';
import { SdkOptions } from './options';
import { transportDefaults } from '../constants/transport-defaults';
import { retryDefaults } from '../constants/retry-defaults';
import { breakerDefaults } from '../constants/breaker-defaults';
import { redactionDefaults } from '../constants/redaction-defaults';
import { validateOptions } from './validate-options';

export function resolveConfig(options: SdkOptions): SdkConfig {
  validateOptions(options);
  const config: SdkConfig = {
    dsn: new Dsn(options.dsn),
    service: options.service ?? 'unknown-service',
    environment: options.environment ?? 'production',
    ...(options.release !== undefined && { release: options.release }),
    ...(options.sampling !== undefined && { sampling: options.sampling }),
    ...(options.metrics !== undefined && { metrics: options.metrics }),
    sampleRate: options.sampling?.rate ?? 1,
    enabled: options.enabled ?? true,
    debug: options.debug ?? false,
    redact: Object.freeze(
      options.pii?.redactDefaults === false
        ? [...(options.pii?.fields ?? [])]
        : [...redactionDefaults, ...(options.pii?.fields ?? [])]
    ),
    transport: Object.freeze({
      ...transportDefaults,
      ...options.transport,
      retry: Object.freeze({ ...retryDefaults, ...options.transport?.retry }),
      breaker: Object.freeze({
        ...breakerDefaults,
        ...options.transport?.breaker,
      }),
    }),
  };
  return Object.freeze(config);
}
