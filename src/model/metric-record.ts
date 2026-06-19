import { Attributes } from '../types/attributes';
import { TelemetryEvent } from './telemetry-event';

export interface MetricRecord extends TelemetryEvent {
  kind: 'metric';
  name: string;
  unit?: string;
  value: number;
  attributes: Attributes;
}
