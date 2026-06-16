import { StackFrame } from './stack-frame';
import { TelemetryEvent } from './telemetry-event';

export interface ErrorEvent extends TelemetryEvent {
  kind: 'error';
  name: string;
  message: string;
  stack: StackFrame[];
  fatal: boolean;
}
