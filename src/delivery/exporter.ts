import { Envelope } from '../model/envelope';

export interface ExportResult {
  ok: boolean;
}

export interface Exporter {
  export(envelope: Envelope): Promise<ExportResult>;
}
