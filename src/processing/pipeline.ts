import { TelemetryEvent } from '../model/telemetry-event';
import { Processor } from './processor';

export class Pipeline {
  constructor(private readonly processors: Processor[]) {}

  run(event: TelemetryEvent): TelemetryEvent | null {
    let current: TelemetryEvent | null = event;
    for (const processor of this.processors) {
      if (current === null) {
        return null;
      }
      current = processor.process(current);
    }
    return current;
  }
}
