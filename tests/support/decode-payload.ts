import { gunzip } from 'node:zlib';
import { promisify } from 'node:util';
import { ExportPayload } from '../../src/delivery/export-payload';

const gunzipAsync = promisify(gunzip);

export async function decodePayload(payload: ExportPayload): Promise<unknown> {
  const json = await gunzipAsync(payload.body);
  return JSON.parse(json.toString());
}
