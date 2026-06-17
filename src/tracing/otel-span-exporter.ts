import { HrTime } from '@opentelemetry/api';
import { ExportResult, ExportResultCode } from '@opentelemetry/core';
import { ReadableSpan, SpanExporter } from '@opentelemetry/sdk-trace-base';
import { SdkConfig } from '../config/config';
import { Dispatcher } from '../delivery/dispatcher';
import { EventContext } from '../model/event-context';
import { SpanRecord, SpanStatus } from '../model/span-record';

export class OtelSpanExporter implements SpanExporter {
  constructor(
    private readonly dispatcher: Dispatcher,
    private readonly config: SdkConfig
  ) {}

  export(spans: ReadableSpan[], resultCallback: (result: ExportResult) => void): void {
    try {
      for (const span of spans) {
        this.dispatcher.enqueue(this.toSpanRecord(span));
      }
      resultCallback({ code: ExportResultCode.SUCCESS });
    } catch {
      resultCallback({ code: ExportResultCode.FAILED });
    }
  }

  shutdown(): Promise<void> {
    return Promise.resolve();
  }

  private toSpanRecord(span: ReadableSpan): SpanRecord {
    const { traceId, spanId } = span.spanContext();
    const startTime = hrTimeToMs(span.startTime);
    const endTime = hrTimeToMs(span.endTime);
    const context: EventContext = Object.freeze({
      service: this.config.service,
      environment: this.config.environment,
      traceId,
      spanId,
      ...(this.config.release !== undefined && { release: this.config.release }),
    });
    const status: SpanStatus = Object.freeze({
      code: span.status.code,
      ...(span.status.message !== undefined && { message: span.status.message }),
    });
    const parentSpanId = span.parentSpanContext?.spanId;
    return Object.freeze({
      kind: 'span',
      timestamp: startTime,
      context,
      name: span.name,
      ...(parentSpanId !== undefined && { parentSpanId }),
      startTime,
      endTime,
      duration: endTime - startTime,
      status,
      attributes: span.attributes,
    });
  }
}

function hrTimeToMs([seconds, nanoseconds]: HrTime): number {
  return seconds * 1000 + nanoseconds / 1_000_000;
}
