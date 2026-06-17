import { Randomness } from '../../src/foundation/randomness';

export class FixedRandomness implements Randomness {
  constructor(private readonly value: number) {}

  next(): number {
    return this.value;
  }

  bytes(count: number): Buffer {
    return Buffer.alloc(count, this.value);
  }
}
