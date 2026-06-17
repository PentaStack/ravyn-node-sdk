import { Clock } from '../foundation/clock';
import { Diagnostics } from '../foundation/diagnostics';
import { LogSource } from './log-source';
import { Sink } from './sink';

export abstract class BaseLogSource implements LogSource {
  abstract readonly name: string;
  private installed = false;

  constructor(
    protected readonly sink: Sink,
    protected readonly clock: Clock,
    protected readonly service: string,
    protected readonly environment: string,
    protected readonly diagnostics: Diagnostics
  ) {}

  install(): void {
    if (this.installed) {
      this.diagnostics.warn(`${this.name} source already installed — skipping`);
      return;
    }
    this.doInstall();
    this.installed = true;
  }

  dispose(): void {
    if (!this.installed) {
      return;
    }
    this.doDispose();
    this.installed = false;
  }

  protected isInstalled(): boolean {
    return this.installed;
  }

  protected abstract doInstall(): void;
  protected abstract doDispose(): void;
}
