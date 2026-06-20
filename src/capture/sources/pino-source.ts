import { guard } from '../../foundation/guard';
import { parseJsonObject } from '../../foundation/parse-json-object';
import { BaseLogSource } from '../base-log-source';
import { toPinoLogRecord } from './pino-log-record';

export class PinoSource extends BaseLogSource {
  readonly name = 'pino';

  write(chunk: string): void {
    if (!this.isInstalled()) {
      return;
    }
    guard(
      () => {
        const parsed = parseJsonObject(chunk);
        if (parsed === null) {
          return;
        }
        this.sink.emit(
          toPinoLogRecord(parsed, this.clock, {
            service: this.service,
            environment: this.environment,
          })
        );
      },
      (error) => this.diagnostics.record(error)
    );
  }

  protected doInstall(): void {}

  protected doDispose(): void {}
}
