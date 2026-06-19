import { MetricsOptions } from './metrics-options';
import { SamplingOptions } from './sampling-options';
import { TransportOptions } from './transport-options';

export interface SdkOptions {
  dsn: string;
  service?: string;
  environment?: string;
  release?: string;
  enabled?: boolean;
  debug?: boolean;
  transport?: TransportOptions;
  sampling?: SamplingOptions;
  metrics?: MetricsOptions;
}
