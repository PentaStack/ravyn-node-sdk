import { TelemetryEvent } from '../model/telemetry-event';

export class EventBuffer {
  private readonly events: TelemetryEvent[] = [];

  add(event: TelemetryEvent): void {
    this.events.push(event);
  }

  drain(): TelemetryEvent[] {
    return this.events.splice(0);
  }
}
