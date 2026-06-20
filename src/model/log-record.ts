import { Attributes } from '../types/attributes';
import { LogLevel } from '../types/log-level';
import { TelemetryEvent } from './telemetry-event';

export interface LogRecord extends TelemetryEvent {
  kind: 'log';
  source: string;
  level: LogLevel;
  message: string;
  attributes?: Attributes;
}
