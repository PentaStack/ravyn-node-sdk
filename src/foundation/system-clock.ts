import { Clock } from './clock';

export class SystemClock implements Clock {
  now(): number {
    return Date.now();
  }
}
