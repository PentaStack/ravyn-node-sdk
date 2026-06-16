import { Dsn } from '../config/dsn';
import { Exporter, ExportResult } from './exporter';
import { ExportPayload } from './export-payload';

export class HttpExporter implements Exporter {
  constructor(private readonly dsn: Dsn) {}

  async export(payload: ExportPayload): Promise<ExportResult> {
    try {
      const response = await fetch(this.dsn.endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Encoding': payload.contentEncoding,
        },
        body: payload.body,
      });
      return { ok: response.ok };
    } catch {
      return { ok: false };
    }
  }
}
