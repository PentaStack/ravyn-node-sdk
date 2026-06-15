import { Envelope } from '../model/envelope';
import { Exporter, ExportResult } from './exporter';

export class InMemoryExporter implements Exporter {
  readonly envelopes: Envelope[] = [];

  export(envelope: Envelope): Promise<ExportResult> {
    this.envelopes.push(envelope);
    return Promise.resolve({ ok: true });
  }
}
