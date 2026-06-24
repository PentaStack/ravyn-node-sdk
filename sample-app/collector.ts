import { createServer, IncomingMessage, ServerResponse } from 'node:http';
import { appendFileSync } from 'node:fs';
import { gunzip } from 'node:zlib';
import { promisify } from 'node:util';

const gunzipAsync = promisify(gunzip);
const PORT = 9008;
const LOG_FILE = new URL('received.ndjson', import.meta.url);

interface ReceivedEvent {
  kind: string;
  source?: string;
  message?: string;
  name?: string;
  fatal?: boolean;
  value?: number;
  unit?: string;
  duration?: number;
  parentSpanId?: string;
}

interface ReceivedEnvelope {
  sdk: { name: string; version: string };
  events: ReceivedEvent[];
}

function summarize(event: ReceivedEvent): string {
  if (event.kind === 'error') {
    const fatal = event.fatal === true ? '  [fatal]' : '';
    return `  error  ${event.name ?? 'Error'}: ${event.message ?? ''}${fatal}`;
  }
  if (event.kind === 'log') {
    return `  log    [${event.source ?? '?'}] ${event.message ?? ''}`;
  }
  if (event.kind === 'metric') {
    return `  metric ${event.name ?? '?'} = ${event.value ?? '?'}${event.unit ? ` ${event.unit}` : ''}`;
  }
  if (event.kind === 'span') {
    const child = event.parentSpanId !== undefined ? '  (child)' : '  (root)';
    return `  span   ${event.name ?? '?'} ${event.duration ?? '?'}ms${child}`;
  }
  return `  ${event.kind}`;
}

function collectBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function handle(
  req: IncomingMessage,
  res: ServerResponse
): Promise<void> {
  const raw = await collectBody(req);
  const encoding = req.headers['content-encoding'];
  const json = encoding === 'gzip' ? await gunzipAsync(raw) : raw;
  appendFileSync(LOG_FILE, json.toString() + '\n');
  const envelope: ReceivedEnvelope = JSON.parse(json.toString());
  console.log(
    `[collector] +${envelope.events.length} event(s) from ${envelope.sdk.name}@${envelope.sdk.version}`
  );
  for (const event of envelope.events) {
    console.log(summarize(event));
  }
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
