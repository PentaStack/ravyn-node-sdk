import { Diagnostics } from './diagnostics';

export function detectEarlyLoad(
  cache: Record<string, unknown> | undefined,
  diagnostics: Diagnostics
): void {
  if (cache === undefined) {
    return;
  }
  const known = [
    { id: 'pino', pattern: /[/\\]pino[/\\]/ },
    { id: 'winston', pattern: /[/\\]winston[/\\]/ },
  ];
  const keys = Object.keys(cache);
  for (const { id, pattern } of known) {
    if (keys.some((key) => pattern.test(key))) {
      diagnostics.warn(
        `${id} was loaded before init() — loggers created before SDK init may miss capture`
      );
    }
  }
}
