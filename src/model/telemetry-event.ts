import { EventContext } from './event-context';

export type Kind = 'log' | 'error' | 'trace' | 'span' | 'metric';

export interface TelemetryEvent {
  kind: Kind;
  timestamp: number;
  context: EventContext;
}
