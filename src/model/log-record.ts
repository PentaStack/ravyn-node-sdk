import { Attributes } from '../types/attributes';
import { TelemetryEvent } from './telemetry-event';

export interface LogRecord extends TelemetryEvent {
  kind: 'log';
  source: string;
  message: string;
  attributes?: Attributes;
}
