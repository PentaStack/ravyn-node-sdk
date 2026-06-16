import { ProcessErrors } from './process-errors';

export class NodeProcessErrors implements ProcessErrors {
  addUncaughtException(handler: (error: unknown) => void): void {
    process.on('uncaughtException', handler);
  }

  removeUncaughtException(handler: (error: unknown) => void): void {
    process.off('uncaughtException', handler);
  }

  addUnhandledRejection(handler: (reason: unknown) => void): void {
    process.on('unhandledRejection', handler);
  }

  removeUnhandledRejection(handler: (reason: unknown) => void): void {
    process.off('unhandledRejection', handler);
  }
}
