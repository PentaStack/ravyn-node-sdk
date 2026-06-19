import { LogRecord } from './log-record';
import { TelemetryEvent } from './telemetry-event';

export function isLogRecord(event: TelemetryEvent): event is LogRecord {
  return event.kind === 'log';
}
