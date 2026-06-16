import { Exporter, ExportResult } from './exporter';
import { ExportPayload } from './export-payload';

export class InMemoryExporter implements Exporter {
  readonly payloads: ExportPayload[] = [];

  export(payload: ExportPayload): Promise<ExportResult> {
    this.payloads.push(payload);
    return Promise.resolve({ ok: true });
  }
}
