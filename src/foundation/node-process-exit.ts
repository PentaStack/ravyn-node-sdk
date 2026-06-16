import { ProcessExit } from './process-exit';

export class NodeProcessExit implements ProcessExit {
  exit(code: number): void {
    process.exit(code);
  }
}
