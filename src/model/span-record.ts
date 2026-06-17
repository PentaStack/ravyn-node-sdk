import { Attributes } from '../types/attributes';
import { TelemetryEvent } from './telemetry-event';

export interface SpanStatus {
  code: number;
  message?: string;
}

export interface SpanRecord extends TelemetryEvent {
  kind: 'span';
  name: string;
  parentSpanId?: string;
  startTime: number;
  endTime: number;
  duration: number;
  status: SpanStatus;
  attributes: Attributes;
}
