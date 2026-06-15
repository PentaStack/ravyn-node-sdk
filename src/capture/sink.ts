import { TelemetryEvent } from '../model/telemetry-event';

export interface Sink {
  emit(event: TelemetryEvent): void;
}
