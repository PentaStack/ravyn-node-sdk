import { defaults } from '../constants/defaults';
import { SdkConfig } from './config';
import { Dsn } from './dsn';
import { resolveRedact } from './resolve-redact';
import { resolveTransport } from './resolve-transport';
import { SdkOptions } from './options';
import { validateOptions } from './validate-options';

export function resolveConfig(options: SdkOptions): SdkConfig {
  validateOptions(options);
  const config: SdkConfig = {
    dsn: new Dsn(options.dsn),
    service: options.service ?? defaults.SERVICE,
    environment: options.environment ?? defaults.ENVIRONMENT,
    ...(options.release !== undefined && { release: options.release }),
    ...(options.sampling !== undefined && { sampling: options.sampling }),
    ...(options.tracing !== undefined && { tracing: options.tracing }),
    ...(options.metrics !== undefined && { metrics: options.metrics }),
    sampleRate: options.sampling?.rate ?? defaults.SAMPLING.RATE,
    enabled: options.enabled ?? defaults.ENABLED,
    debug: options.debug ?? defaults.DEBUG,
    redact: resolveRedact(options.pii),
    transport: resolveTransport(options.transport),
  };
  return Object.freeze(config);
}
