import { consoleMethods } from '../../src/constants/console-method-levels';
import { ConsoleMethods } from '../../src/types/console-methods';

export function snapshotConsole(): () => void {
  const view: ConsoleMethods = console;
  const saved = new Map<keyof ConsoleMethods, (...parts: unknown[]) => void>();
  for (const method of consoleMethods) {
    saved.set(method, view[method]);
  }
  return () => {
    for (const [method, original] of saved) {
      view[method] = original;
    }
  };
}
