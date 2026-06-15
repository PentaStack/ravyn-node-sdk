import { TelemetryEvent } from '../model/telemetry-event';

export interface Processor {
  process(event: TelemetryEvent): TelemetryEvent | null;
}
