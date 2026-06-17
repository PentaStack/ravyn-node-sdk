import { Diagnostics } from '../../src/foundation/diagnostics';

export function testDiagnostics(): Diagnostics {
  return new Diagnostics(false, () => undefined, []);
}
