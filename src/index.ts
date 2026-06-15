import { resolveConfig } from './config/resolve-config';
import { createSdk, Sdk } from './sdk';
import type { SdkOptions } from './config/options';

export type { SdkOptions };

let instance: Sdk | undefined;

export function init(options: SdkOptions): Sdk {
  const config = resolveConfig(options);
  instance = createSdk(config);
  return instance;
}

export async function flush(): Promise<void> {
  try {
    await instance?.deliver();
  } catch {
    return;
  }
}
