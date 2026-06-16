export interface ProcessSignals {
  add(signal: NodeJS.Signals, handler: () => void): void;
  remove(signal: NodeJS.Signals, handler: () => void): void;
}
