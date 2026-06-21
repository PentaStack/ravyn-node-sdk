import { resolveConfig } from './config/resolve-config';
import { guard, guardAsync } from './foundation/guard';
import { createSdk, Sdk } from './sdk';
import type { SdkOptions } from './config/options';

export type { SdkOptions };

let instance: Sdk | undefined;

/**
 * Initializes the SDK and starts capturing telemetry. Call once at startup.
 *
 * Safe to call more than once: the first instance is returned on every call.
 * Returns undefined when `options.enabled` is false. Invalid config throws.
 *
 * @param options - Configuration. Only `dsn` is required; all else has defaults.
 * @returns The running SDK instance, or undefined when disabled.
 */
export function init(options: SdkOptions): Sdk | undefined {
  if (instance) {
    return instance;
  }
  const config = resolveConfig(options);
  if (!config.enabled) {
    return undefined;
  }
  instance = guard(() => createSdk(config));
  return instance;
}

export function captureException(error: unknown): void {
  guard(() => instance?.captureException(error));
}

export async function flush(): Promise<void> {
  await guardAsync(() => instance?.deliver() ?? Promise.resolve());
}

export async function shutdown(): Promise<void> {
  await guardAsync(() => instance?.shutdown() ?? Promise.resolve());
}
