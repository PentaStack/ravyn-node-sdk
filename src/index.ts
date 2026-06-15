import { resolveConfig } from './config/resolve-config';
import { guard, guardAsync } from './foundation/guard';
import { createSdk, Sdk } from './sdk';
import type { SdkOptions } from './config/options';

export type { SdkOptions };

let instance: Sdk | undefined;

export function init(options: SdkOptions): Sdk | undefined {
  const config = resolveConfig(options);
  instance = guard(() => createSdk(config));
  return instance;
}

export async function flush(): Promise<void> {
  await guardAsync(() => instance?.deliver() ?? Promise.resolve());
}
