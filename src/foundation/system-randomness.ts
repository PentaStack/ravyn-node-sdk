import { Randomness } from './randomness';

export class SystemRandomness implements Randomness {
  next(): number {
    return Math.random();
  }
}
