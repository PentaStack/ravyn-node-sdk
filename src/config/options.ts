import { MetricsOptions } from './metrics-options';
import { PiiOptions } from './pii-options';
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
  pii?: PiiOptions;
}
