export interface LogSource {
  readonly name: string;
  install(): void;
  dispose(): void;
}
