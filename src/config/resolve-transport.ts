import { defaults } from '../constants/defaults';
import { TransportConfig } from './transport-config';
import { TransportOptions } from './transport-options';

export function resolveTransport(options: TransportOptions | undefined): TransportConfig {
  return Object.freeze({
    ...defaults.TRANSPORT,
    ...options,
    retry: Object.freeze({ ...defaults.RETRY, ...options?.retry }),
    breaker: Object.freeze({ ...defaults.BREAKER, ...options?.breaker }),
  });
}
