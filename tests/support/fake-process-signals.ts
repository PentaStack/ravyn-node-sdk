import { ProcessSignals } from '../../src/foundation/process-signals';

export class FakeProcessSignals implements ProcessSignals {
  private readonly handlers = new Map<NodeJS.Signals, Set<() => void>>();

  add(signal: NodeJS.Signals, handler: () => void): void {
    const existing = this.handlers.get(signal) ?? new Set<() => void>();
    existing.add(handler);
    this.handlers.set(signal, existing);
  }

  remove(signal: NodeJS.Signals, handler: () => void): void {
    this.handlers.get(signal)?.delete(handler);
  }

  trigger(signal: NodeJS.Signals): void {
    for (const handler of this.handlers.get(signal) ?? []) {
      handler();
    }
  }

  listenerCount(signal: NodeJS.Signals): number {
    return this.handlers.get(signal)?.size ?? 0;
  }
}
