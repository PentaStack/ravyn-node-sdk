import { SdkMeta } from './sdk-meta';
import { TelemetryEvent } from './telemetry-event';

export interface Envelope {
  sentAt: number;
  sdk: SdkMeta;
  events: TelemetryEvent[];
}
