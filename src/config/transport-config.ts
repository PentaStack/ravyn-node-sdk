import { TransportOptions } from './transport-options';
import { RetryConfig } from './retry-config';
import { BreakerConfig } from './breaker-config';

export type TransportConfig = Omit<Required<TransportOptions>, 'retry' | 'breaker'> & {
  retry: RetryConfig;
  breaker: BreakerConfig;
};
