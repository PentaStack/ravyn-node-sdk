import { ProcessErrors } from '../../src/foundation/process-errors';

export class FakeProcessErrors implements ProcessErrors {
  private readonly uncaughtHandlers = new Set<(error: unknown) => void>();
  private readonly rejectionHandlers = new Set<(reason: unknown) => void>();

  addUncaughtException(handler: (error: unknown) => void): void {
    this.uncaughtHandlers.add(handler);
  }

  removeUncaughtException(handler: (error: unknown) => void): void {
    this.uncaughtHandlers.delete(handler);
  }

  addUnhandledRejection(handler: (reason: unknown) => void): void {
    this.rejectionHandlers.add(handler);
  }

  removeUnhandledRejection(handler: (reason: unknown) => void): void {
    this.rejectionHandlers.delete(handler);
  }

  triggerUncaughtException(error: unknown): void {
    for (const h of this.uncaughtHandlers) h(error);
  }

  triggerUnhandledRejection(reason: unknown): void {
    for (const h of this.rejectionHandlers) h(reason);
  }

  uncaughtExceptionListenerCount(): number {
    return this.uncaughtHandlers.size;
  }

  unhandledRejectionListenerCount(): number {
    return this.rejectionHandlers.size;
  }
}
