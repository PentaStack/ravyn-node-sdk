import { Dsn } from './dsn';
import { TransportConfig } from './transport-config';

export interface SdkConfig {
  dsn: Dsn;
  service: string;
  environment: string;
  release?: string;
  enabled: boolean;
  debug: boolean;
  transport: TransportConfig;
  sampling?: { traces?: number };
}
