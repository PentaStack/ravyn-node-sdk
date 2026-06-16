import { ProcessExit } from '../../src/foundation/process-exit';

export class FakeProcessExit implements ProcessExit {
  readonly codes: number[] = [];

  exit(code: number): void {
    this.codes.push(code);
  }
}
