import { TelemetryEvent } from '../model/telemetry-event';

export class EventQueue {
  private readonly events: TelemetryEvent[] = [];
  private dropped = 0;

  constructor(private readonly maxQueueSize: number) {}

  enqueue(event: TelemetryEvent): void {
    if (this.events.length >= this.maxQueueSize) {
      this.events.shift();
      this.dropped += 1;
    }
    this.events.push(event);
  }

  dequeueBatch(max: number): TelemetryEvent[] {
    return this.events.splice(0, max);
  }

  get size(): number {
    return this.events.length;
  }

  get droppedCount(): number {
    return this.dropped;
  }

  get isEmpty(): boolean {
    return this.events.length === 0;
  }
}
