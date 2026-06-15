import { SdkConfig } from './config';
import { Dsn } from './dsn';
import { SdkOptions } from './options';

export function resolveConfig(options: SdkOptions): SdkConfig {
  const config: SdkConfig = {
    dsn: new Dsn(options.dsn),
    service: options.service ?? 'unknown-service',
    environment: options.environment ?? 'production',
    enabled: options.enabled ?? true,
  };
  return Object.freeze(config);
}
