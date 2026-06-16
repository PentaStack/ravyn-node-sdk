export interface ProcessErrors {
  addUncaughtException(handler: (error: unknown) => void): void;
  removeUncaughtException(handler: (error: unknown) => void): void;
  addUnhandledRejection(handler: (reason: unknown) => void): void;
  removeUnhandledRejection(handler: (reason: unknown) => void): void;
}
