import { Dsn } from './dsn';
import { MetricsOptions } from './metrics-options';
import { SamplingOptions } from './sampling-options';
import { TransportConfig } from './transport-config';

export interface SdkConfig {
  dsn: Dsn;
  service: string;
  environment: string;
  release?: string;
  enabled: boolean;
  debug: boolean;
  transport: TransportConfig;
  sampling?: SamplingOptions;
  sampleRate: number;
  metrics?: MetricsOptions;
  redact: readonly string[];
}
