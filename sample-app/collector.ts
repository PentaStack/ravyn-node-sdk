import { createServer, IncomingMessage, ServerResponse } from 'node:http';
import { gunzip } from 'node:zlib';
import { promisify } from 'node:util';

const gunzipAsync = promisify(gunzip);
const PORT = 9000;

function collectBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const raw = await collectBody(req);
  const encoding = req.headers['content-encoding'];
  const json = encoding === 'gzip' ? await gunzipAsync(raw) : raw;
  const envelope = JSON.parse(json.toString());
  console.log('[collector] received envelope:', JSON.stringify(envelope, null, 2));
  res.writeHead(200);
  res.end();
}

createServer((req, res) => {
  handle(req, res).catch((err: unknown) => {
    console.error('[collector] error:', err);
    res.writeHead(500);
    res.end();
  });
}).listen(PORT, () => {
  console.log(`[collector] listening on http://localhost:${PORT}`);
});
