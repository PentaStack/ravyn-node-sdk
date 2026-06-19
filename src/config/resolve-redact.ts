import { defaults } from '../constants/defaults';
import { PiiOptions } from './pii-options';

export function resolveRedact(pii: PiiOptions | undefined): readonly string[] {
  const fields = pii?.fields ?? [];
  return Object.freeze(
    pii?.redactDefaults === false ? [...fields] : [...defaults.REDACTION, ...fields]
  );
}
