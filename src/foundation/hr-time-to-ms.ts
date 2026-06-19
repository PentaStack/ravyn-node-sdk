import { HrTime } from '@opentelemetry/api';

export function hrTimeToMs([seconds, nanoseconds]: HrTime): number {
  return seconds * 1000 + nanoseconds / 1_000_000;
}
