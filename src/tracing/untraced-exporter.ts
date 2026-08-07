import { context } from '@opentelemetry/api';
import { suppressTracing } from '@opentelemetry/core';
import { Exporter, ExportResult } from '../delivery/exporter';
import { ExportPayload } from '../delivery/export-payload';

export class UntracedExporter implements Exporter {
  constructor(private readonly inner: Exporter) {}

  export(payload: ExportPayload): Promise<ExportResult> {
    return context.with(suppressTracing(context.active()), () => this.inner.export(payload));
  }
}
