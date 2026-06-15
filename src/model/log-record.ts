import { TelemetryEvent } from './telemetry-event';

export interface LogRecord extends TelemetryEvent {
  kind: 'log';
  message: string;
}
