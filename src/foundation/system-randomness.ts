import { randomBytes } from 'node:crypto';
import { Randomness } from './randomness';

export class SystemRandomness implements Randomness {
  next(): number {
    return Math.random();
  }

  bytes(count: number): Buffer {
    return randomBytes(count);
  }
}
