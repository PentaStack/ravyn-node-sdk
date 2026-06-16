import { SdkConfig } from './config';
import { Dsn } from './dsn';
import { SdkOptions } from './options';
import { transportDefaults } from '../constants/transport-defaults';

export function resolveConfig(options: SdkOptions): SdkConfig {
  const config: SdkConfig = {
    dsn: new Dsn(options.dsn),
    service: options.service ?? 'unknown-service',
    environment: options.environment ?? 'production',
    enabled: options.enabled ?? true,
    transport: Object.freeze({ ...transportDefaults, ...options.transport }),
  };
  return Object.freeze(config);
}
