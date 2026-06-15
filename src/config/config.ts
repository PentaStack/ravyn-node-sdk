import { Dsn } from './dsn';

export interface SdkConfig {
  dsn: Dsn;
  service: string;
  environment: string;
  enabled: boolean;
}
