import { ExportPayload } from './export-payload';

export interface ExportResult {
  ok: boolean;
}

export interface Exporter {
  export(payload: ExportPayload): Promise<ExportResult>;
}
