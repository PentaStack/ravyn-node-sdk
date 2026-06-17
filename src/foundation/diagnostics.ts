export class Diagnostics {
  private count = 0;

  constructor(
    private readonly enabled: boolean,
    private readonly write: (line: string) => void,
    private readonly secrets: readonly string[]
  ) {}

  record(error: unknown): void {
    this.count += 1;
    if (!this.enabled) {
      return;
    }
    this.write(this.redact(`[pentastack] ${this.describe(error)}\n`));
  }

  warn(message: string): void {
    if (!this.enabled) {
      return;
    }
    this.write(this.redact(`[pentastack] ${message}\n`));
  }

  get errorCount(): number {
    return this.count;
  }

  private describe(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }

  private redact(line: string): string {
    return this.secrets.reduce(
      (text, secret) => (secret.length > 0 ? text.split(secret).join('[REDACTED]') : text),
      line
    );
  }
}
