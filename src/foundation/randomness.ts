export interface Randomness {
  next(): number;
  bytes(count: number): Buffer;
}
