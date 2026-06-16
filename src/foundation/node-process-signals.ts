import { ProcessSignals } from './process-signals';

export class NodeProcessSignals implements ProcessSignals {
  add(signal: NodeJS.Signals, handler: () => void): void {
    process.on(signal, handler);
  }

  remove(signal: NodeJS.Signals, handler: () => void): void {
    process.off(signal, handler);
  }
}
