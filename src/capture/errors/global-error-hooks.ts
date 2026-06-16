import { Clock } from '../../foundation/clock';
import { Diagnostics } from '../../foundation/diagnostics';
import { ProcessErrors } from '../../foundation/process-errors';
import { ProcessExit } from '../../foundation/process-exit';
import { guard } from '../../foundation/guard';
import { guardAsync } from '../../foundation/guard';
import { EventContext } from '../../model/event-context';
import { Sink } from '../sink';
import { toErrorEvent } from './to-error-event';

export class GlobalErrorHooks {
  private readonly onUncaught = (error: unknown): void => {
    guard(
      () => {
        this.sink.emit(toErrorEvent(error, true, this.clock, this.context));
        void this.flushThenExit();
      },
      (fault) => this.diagnostics.record(fault)
    );
  };

  private readonly onUnhandledRejection = (reason: unknown): void => {
    guard(
      () => this.sink.emit(toErrorEvent(reason, false, this.clock, this.context)),
      (fault) => this.diagnostics.record(fault)
    );
  };

  constructor(
    private readonly sink: Sink,
    private readonly clock: Clock,
    private readonly context: EventContext,
    private readonly flush: () => Promise<void>,
    private readonly processErrors: ProcessErrors,
    private readonly exit: ProcessExit,
    private readonly diagnostics: Diagnostics
  ) {}

  install(): void {
    this.processErrors.addUncaughtException(this.onUncaught);
    this.processErrors.addUnhandledRejection(this.onUnhandledRejection);
  }

  uninstall(): void {
    this.processErrors.removeUncaughtException(this.onUncaught);
    this.processErrors.removeUnhandledRejection(this.onUnhandledRejection);
  }

  private async flushThenExit(): Promise<void> {
    await guardAsync(
      () => this.flush(),
      (fault) => this.diagnostics.record(fault)
    );
    this.exit.exit(1);
  }
}
