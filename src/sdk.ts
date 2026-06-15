import { ConsoleSource } from './capture/sources/console-source';
import { Sink } from './capture/sink';
import { SdkConfig } from './config/config';
import { sdkMeta } from './constants/sdk-meta';
import { EventBuffer } from './delivery/event-buffer';
import { Exporter } from './delivery/exporter';
import { HttpExporter } from './delivery/http-exporter';
import { Clock } from './foundation/clock';
import { guard, guardAsync } from './foundation/guard';
import { SystemClock } from './foundation/system-clock';
import { Envelope } from './model/envelope';
import { SdkMeta } from './model/sdk-meta';
import { TelemetryEvent } from './model/telemetry-event';
import { Pipeline } from './processing/pipeline';

export class Sdk implements Sink {
  constructor(
    private readonly pipeline: Pipeline,
    private readonly buffer: EventBuffer,
    private readonly exporter: Exporter,
    private readonly clock: Clock,
    private readonly meta: SdkMeta
  ) {}

  emit(event: TelemetryEvent): void {
    guard(() => {
      const processed = this.pipeline.run(event);
      if (processed === null) {
        return;
      }
      this.buffer.add(processed);
    });
  }

  async deliver(): Promise<void> {
    await guardAsync(async () => {
      const events = this.buffer.drain();
      if (events.length === 0) {
        return;
      }
      const envelope: Envelope = {
        sentAt: this.clock.now(),
        sdk: this.meta,
        events,
      };
      await this.exporter.export(envelope);
    });
  }
}

export function createSdk(
  config: SdkConfig,
  dependencies: { clock?: Clock; exporter?: Exporter } = {}
): Sdk {
  const clock = dependencies.clock ?? new SystemClock();
  const exporter = dependencies.exporter ?? new HttpExporter(config.dsn);
  const buffer = new EventBuffer();
  const pipeline = new Pipeline([]);
  const sdk = new Sdk(pipeline, buffer, exporter, clock, sdkMeta);
  const source = new ConsoleSource(
    sdk,
    clock,
    config.service,
    config.environment
  );
  source.install();
  return sdk;
}
