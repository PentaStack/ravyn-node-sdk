import { Sink } from '../../src/capture/sink';
import { TelemetryEvent } from '../../src/model/telemetry-event';

export class FakeSink implements Sink {
  readonly events: TelemetryEvent[] = [];

  emit(event: TelemetryEvent): void {
    this.events.push(event);
  }

  reset(): void {
    this.events.length = 0;
  }
}
