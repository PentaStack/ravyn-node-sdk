import { Randomness } from '../foundation/randomness';
import { TelemetryEvent } from '../model/telemetry-event';
import { Processor } from './processor';

export class RateSampler implements Processor {
  constructor(
    private readonly randomness: Randomness,
    private readonly rate: number
  ) {}

  process(event: TelemetryEvent): TelemetryEvent | null {
    if (this.rate >= 1) {
      return event;
    }
    return this.randomness.next() < this.rate ? event : null;
  }
}
