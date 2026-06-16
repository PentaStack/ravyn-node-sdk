import { Dsn } from './dsn';
import { TransportConfig } from './transport-config';

export interface SdkConfig {
  dsn: Dsn;
  service: string;
  environment: string;
  enabled: boolean;
  transport: TransportConfig;
}
