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
          // TODO: These are hardcoded dev UUIDs. Replace with real tenant wiring fetched from the DSN or SDK config in the future.
          'X-Ravyn-Customer-Id': '026107ab-ebe3-4356-8048-569fa8e65a1a',
          'X-Ravyn-Project-Id': '5da333dc-eafe-4fe2-a774-25138581023c',
        },
        body: payload.body,
      });
      return { ok: response.ok };
    } catch {
      return { ok: false };
    }
  }
}
