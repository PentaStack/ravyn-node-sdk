import { BreakerConfig } from '../config/breaker-config';

export const breakerDefaults: BreakerConfig = Object.freeze({
  failureThreshold: 5,
  cooldownMs: 60_000,
});
