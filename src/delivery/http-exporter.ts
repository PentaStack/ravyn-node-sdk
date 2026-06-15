import { Dsn } from '../config/dsn';
import { Envelope } from '../model/envelope';
import { Exporter, ExportResult } from './exporter';

export class HttpExporter implements Exporter {
  constructor(private readonly dsn: Dsn) {}

  async export(envelope: Envelope): Promise<ExportResult> {
    try {
      const response = await fetch(this.dsn.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(envelope),
      });
      return { ok: response.ok };
    } catch {
      return { ok: false };
    }
  }
}
