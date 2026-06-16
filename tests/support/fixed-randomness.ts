import { Randomness } from '../../src/foundation/randomness';

export class FixedRandomness implements Randomness {
  constructor(private readonly value: number) {}

  next(): number {
    return this.value;
  }
}
