import { Diagnostics } from '../../src/foundation/diagnostics';

export class TestDiagnostics extends Diagnostics {
  readonly lines: string[] = [];
  readonly warnings: string[] = [];

  constructor() {
    super(true, (line) => this.lines.push(line), []);
  }

  override warn(message: string): void {
    this.warnings.push(message);
    super.warn(message);
  }
}
