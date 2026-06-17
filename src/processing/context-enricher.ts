import { ContextAccessor } from '../tracing/context-accessor';
import { TelemetryEvent } from '../model/telemetry-event';
import { Processor } from './processor';

export class ContextEnricher implements Processor {
  constructor(
    private readonly accessor: ContextAccessor,
    private readonly service: string,
    private readonly environment: string,
    private readonly release: string | undefined
  ) {}

  process(event: TelemetryEvent): TelemetryEvent {
    const span = this.accessor.getSpanContext();
    return Object.freeze({
      ...event,
      context: Object.freeze({
        service: this.service,
        environment: this.environment,
        ...(this.release !== undefined && { release: this.release }),
        ...(span !== undefined && { traceId: span.traceId, spanId: span.spanId }),
      }),
    });
  }
}
