import { gzip } from 'node:zlib';
import { promisify } from 'node:util';
import { Envelope } from '../model/envelope';
import { ExportPayload } from './export-payload';

const gzipAsync = promisify(gzip);

export class Compressor {
  async compress(envelope: Envelope): Promise<ExportPayload> {
    const json = JSON.stringify(envelope);
    const body = await gzipAsync(json);
    return { body, contentEncoding: 'gzip' };
  }
}
