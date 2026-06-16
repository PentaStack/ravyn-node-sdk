# Plan: Issue 2 — Compression

## Context

Issue 1 (Dispatcher seam) is done. The delivery chain is:

```
console.log → ConsoleSource → Sdk.emit → Pipeline → Dispatcher.enqueue
→ EventQueue → Batcher → Dispatcher.flushBatch → Exporter.export(Envelope)
```

`Dispatcher.flushBatch` currently assembles an `Envelope` and calls
`this.exporter.export(envelope)`. `HttpExporter.export` JSON.stringifies the envelope
and POSTs it. `InMemoryExporter.export` pushes the `Envelope` directly into its array.
Integration tests inspect `InMemoryExporter.envelopes[0]` or parse `fetchSpy` body with
`JSON.parse(init.body)`.

Issue 2 inserts a `Compressor` between envelope assembly and the exporter. The compressed
body replaces the JSON string as the transport payload. The collector must be able to
gunzip the body back to the canonical `Envelope`.

## Key Design Decision: who serializes, who compresses, and what does `Exporter` receive?

### Rejected: compression inside `HttpExporter`

Putting `JSON.stringify` + `gzip` inside `HttpExporter` violates SRP — the exporter's
one job is sending bytes, not encoding them — and it makes `Compressor` vestigial.
`ARCHITECTURE.md` §11 lists `Compressor` as a named collaborator in the delivery chain
between `Batcher` and the exporter, not inside the exporter.

### Rejected: `Exporter` keeps receiving `Envelope`; `Dispatcher` discards the `Compressor` output

If the `Exporter` still receives `Envelope`, then `Compressor` must live inside
`HttpExporter` to do anything useful, which collapses back to the rejected option above.
Alternatively the `Dispatcher` would compress but then pass the raw envelope anyway, making
compression invisible to the port — the `Content-Encoding` header would have to be set by
magic inside `HttpExporter` with no input to guide it.

### Chosen: introduce `ExportPayload`; change the `Exporter` port; `Compressor` lives in `Dispatcher`

```
Dispatcher.flushBatch:
  envelope = { sentAt, sdk, events }
  payload  = await compressor.compress(envelope)   // Envelope → ExportPayload
  await guardAsync(() => exporter.export(payload)) // ExportPayload → ExportResult
```

`Compressor` is a single-responsibility class:
- Input: `Envelope`
- Output: `Promise<ExportPayload>` where `ExportPayload = { body: Buffer; contentEncoding: string }`
- Implementation: `JSON.stringify(envelope)` → `node:zlib` gzip → `Buffer`; `contentEncoding = 'gzip'`

`HttpExporter.export(payload: ExportPayload)`:
- sends `payload.body` as the POST body
- sets `Content-Encoding: payload.contentEncoding` header
- drops `Content-Type: application/json` (the body is now opaque bytes, not JSON text)

`InMemoryExporter.export(payload: ExportPayload)`:
- stores `ExportPayload[]` instead of `Envelope[]`
- callers that previously read `envelopes[0]` must gunzip+parse; a small test helper
  `decodePayload(payload: ExportPayload): Promise<Envelope>` covers this

`Exporter` port signature changes from `export(envelope: Envelope)` to
`export(payload: ExportPayload)`.

`ExportPayload` is a new type in `src/delivery/export-payload.ts`.

This design is:
- Strongly typed at every boundary — no `any`, no Buffer cast
- Single-responsibility: `Compressor` serializes+compresses, `Exporter` sends
- DI-clean: `Compressor` is constructed in `createSdk` and injected into `Dispatcher`
- Testable in isolation: `Compressor` unit-tested with round-trip gunzip; `HttpExporter`
  unit-tested with a pre-built `ExportPayload`
- Wire-shape assertions remain possible: gunzip the stored payload and compare the `Envelope`
- Zero new runtime dependencies: `node:zlib` only

## Files

### New files

| Path | Purpose |
|---|---|
| `src/delivery/export-payload.ts` | `ExportPayload` type: `{ body: Buffer; contentEncoding: string }` |
| `src/delivery/compressor.ts` | `Compressor` class: `compress(envelope: Envelope): Promise<ExportPayload>` via `node:zlib` gzip |
| `tests/delivery/compressor.test.ts` | Unit tests for `Compressor` (round-trip, fault isolation) |
| `tests/support/decode-payload.ts` | `decodePayload(payload: ExportPayload): Promise<Envelope>` helper for tests |
| `sample-app/collector.ts` | Throwaway HTTP server: gunzips the body, logs decoded `Envelope` |

### Modified files

| Path | Change |
|---|---|
| `src/delivery/exporter.ts` | `Exporter.export` parameter: `Envelope` → `ExportPayload` |
| `src/delivery/http-exporter.ts` | Accept `ExportPayload`; send `body`, set `Content-Encoding` header |
| `src/delivery/in-memory-exporter.ts` | Accept `ExportPayload`; store `ExportPayload[]` (field renamed `payloads`) |
| `src/delivery/dispatcher.ts` | Accept injected `Compressor`; call `compressor.compress(envelope)` before `exporter.export` |
| `src/sdk.ts` | Construct `Compressor` in `createSdk`; inject into `Dispatcher` |
| `tests/delivery/http-exporter.test.ts` | Build `ExportPayload` fixtures; assert `Content-Encoding: gzip` header |
| `tests/delivery/dispatcher.test.ts` | Wire `Compressor` in test helper; update assertions to use `decodePayload` |
| `tests/integration/log-line.test.ts` | Update `InMemoryExporter` assertions to use `decodePayload`; update fetch-spy assertion to gunzip body |
| `tests/integration/flush.test.ts` | Update fetch-spy assertion to gunzip body before `JSON.parse` |
| `tests/integration/fault-isolation.test.ts` | Wire `Compressor` where `Dispatcher` is constructed directly |

## Exact interface/signature changes

### `src/delivery/export-payload.ts` (new)

```ts
export interface ExportPayload {
  body: Buffer;
  contentEncoding: string;
}
```

### `src/delivery/compressor.ts` (new)

```ts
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
```

### `src/delivery/exporter.ts` (modified)

```ts
import { ExportPayload } from './export-payload';

export interface ExportResult {
  ok: boolean;
}

export interface Exporter {
  export(payload: ExportPayload): Promise<ExportResult>;
}
```

`Envelope` import is removed; `ExportPayload` is imported instead.

### `src/delivery/http-exporter.ts` (modified)

```ts
import { Dsn } from '../config/dsn';
import { Exporter, ExportResult } from './exporter';
import { ExportPayload } from './export-payload';

export class HttpExporter implements Exporter {
  constructor(private readonly dsn: Dsn) {}

  async export(payload: ExportPayload): Promise<ExportResult> {
    try {
      const response = await fetch(this.dsn.endpoint, {
        method: 'POST',
        headers: { 'Content-Encoding': payload.contentEncoding },
        body: payload.body,
      });
      return { ok: response.ok };
    } catch {
      return { ok: false };
    }
  }
}
```

Note: `Content-Type: application/json` is dropped — the body is gzip bytes. If the gateway
requires it, add it in a later issue when the full transport options are wired.

### `src/delivery/in-memory-exporter.ts` (modified)

```ts
import { Exporter, ExportResult } from './exporter';
import { ExportPayload } from './export-payload';

export class InMemoryExporter implements Exporter {
  readonly payloads: ExportPayload[] = [];

  export(payload: ExportPayload): Promise<ExportResult> {
    this.payloads.push(payload);
    return Promise.resolve({ ok: true });
  }
}
```

### `src/delivery/dispatcher.ts` (modified)

Constructor gains a `Compressor` parameter. `flushBatch` awaits `compressor.compress` then
calls `exporter.export(payload)`.

```ts
constructor(
  private readonly queue: EventQueue,
  private readonly compressor: Compressor,
  private readonly exporter: Exporter,
  private readonly clock: Clock,
  private readonly meta: SdkMeta,
  private readonly maxBatchSize: number
) {}
```

`flushBatch` change:

```ts
async flushBatch(): Promise<void> {
  this.batcher?.clear();
  const events = this.queue.dequeueBatch(this.maxBatchSize);
  if (events.length === 0) {
    return;
  }
  const envelope: Envelope = {
    sentAt: this.clock.now(),
    sdk: this.meta,
    events,
  };
  const payload = await guardAsync(() => this.compressor.compress(envelope));
  if (payload === undefined) {
    return;
  }
  await guardAsync(() => this.exporter.export(payload));
}
```

### `src/sdk.ts` — `createSdk` (modified)

```ts
const compressor = new Compressor();
const dispatcher = new Dispatcher(queue, compressor, exporter, clock, sdkMeta, maxBatchSize);
```

`Compressor` is imported from `./delivery/compressor`. No public injection seam needed —
`Compressor` has no injectable clock or randomness, and tests inject `InMemoryExporter`
which bypasses the HTTP path entirely. A `compressor` override in `dependencies` is
unnecessary for Phase 2.

### `tests/support/decode-payload.ts` (new)

```ts
import { gunzip } from 'node:zlib';
import { promisify } from 'node:util';
import { Envelope } from '../../src/model/envelope';
import { ExportPayload } from '../../src/delivery/export-payload';

const gunzipAsync = promisify(gunzip);

export async function decodePayload(payload: ExportPayload): Promise<Envelope> {
  const json = await gunzipAsync(payload.body);
  return JSON.parse(json.toString()) as Envelope;
}
```

Note: the `as Envelope` cast here is acceptable only in test support code — not in src.
If strict no-cast is preferred even in tests, use a Zod schema or manual field assertions
at the call site instead. Recommend asserting individual fields in tests rather than
using `decodePayload` with an `as` cast.

### `sample-app/collector.ts` (new)

Minimal Express-free HTTP server using `node:http`. On every POST:
1. Collects body chunks
2. Checks `Content-Encoding: gzip`; if present, calls `gunzip` on the buffer
3. Parses the decompressed bytes as JSON
4. Logs the decoded `Envelope` to stdout

```ts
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
```

## TDD Slice Sequence

Each slice is a single failing test → minimal implementation → green. Slices are
ordered so each builds on the previous with no throwaway code.

---

### Slice 1 — `ExportPayload` type exists and is importable

**Test** (`tests/delivery/compressor.test.ts`):
```
it('produces a Buffer body with contentEncoding gzip')
```
Assert: `payload.body` is a `Buffer`, `payload.contentEncoding === 'gzip'`.

**Minimal implementation**:
- Create `src/delivery/export-payload.ts` with the `ExportPayload` interface.
- Create `src/delivery/compressor.ts` with `Compressor.compress` returning gzip of
  `JSON.stringify(envelope)`.

---

### Slice 2 — Round-trip: gzip then gunzip yields the original `Envelope`

**Test** (`tests/delivery/compressor.test.ts`):
```
it('round-trip: gunzip of the compressed body parses back to the original envelope')
```
Use `node:zlib` `gunzip` directly in the test. Assert the parsed object deep-equals the
input `Envelope`.

**Minimal implementation**: No source change — `Compressor` from Slice 1 is already
sufficient. This test is pure verification.

---

### Slice 3 — `Compressor` fault does not crash the `Dispatcher` (`guardAsync` wraps compress)

**Test** (`tests/delivery/compressor.test.ts`):
```
it('a compressor that throws is absorbed by guardAsync in flushBatch')
```
Create a `ThrowingCompressor` (local test class). Wire it into `Dispatcher` with an
`InMemoryExporter`. Enqueue one event and call `flushBatch`. Assert `exporter.payloads`
is empty (batch discarded, no crash) and the call does not throw.

**Minimal implementation**:
- Update `Dispatcher` constructor to accept `Compressor`.
- Update `flushBatch` to `await guardAsync(() => compressor.compress(envelope))`,
  return early if `undefined`.
- Update `src/sdk.ts` to construct `Compressor` and pass it to `Dispatcher`.

This is the minimal change that makes Slice 3 green and makes the existing dispatcher
tests compile (they must be updated to pass a `Compressor` to the constructor).

---

### Slice 4 — `Exporter` port accepts `ExportPayload`; `InMemoryExporter` stores payloads

**Test** (update `tests/delivery/dispatcher.test.ts`):
```
it('assembles one envelope from the batch with sentAt from the clock')
```
Change test to: wire `Compressor` + `InMemoryExporter`; after `flush`, gunzip
`exporter.payloads[0].body` and assert the decoded object deep-equals the expected `Envelope`.

**Minimal implementation**:
- Change `Exporter` interface: `export(payload: ExportPayload): Promise<ExportResult>`.
- Change `InMemoryExporter` to store `ExportPayload[]` (`payloads` field).
- Create `tests/support/decode-payload.ts` helper.
- Update `Dispatcher.flushBatch` to pass `payload` to `exporter.export`.

---

### Slice 5 — `HttpExporter` sends gzip body with `Content-Encoding: gzip`

**Test** (`tests/delivery/http-exporter.test.ts`):
```
it('POSTs a gzip body with Content-Encoding: gzip header')
```
Build a pre-compressed `ExportPayload` (inline gzip in the test setup using `node:zlib`).
Call `HttpExporter.export(payload)`. Assert `fetch` was called with:
- `method: 'POST'`
- `headers['Content-Encoding'] === 'gzip'`
- `init.body` equals `payload.body`

**Minimal implementation**:
- Change `HttpExporter.export` to accept `ExportPayload`, send `payload.body`, set
  `Content-Encoding: payload.contentEncoding`.

This also breaks the existing `http-exporter.test.ts` assertions — update them in this slice.

---

### Slice 6 — Integration: `log-line.test.ts` still passes with decoded envelope assertion

**Test** (update `tests/integration/log-line.test.ts`):

`InMemoryExporter` path: change `exporter.envelopes[0]` → `await decodePayload(exporter.payloads[0])`, assert decoded envelope deep-equals expected shape.

`fetch` spy path: the body is now a `Buffer`. In the test, gunzip `requestInit.body` and
`JSON.parse` to assert the canonical envelope. Confirm `init.headers['Content-Encoding'] === 'gzip'`.

**Minimal implementation**: No source change — this is an assertion update only.

---

### Slice 7 — Integration: `flush.test.ts` still passes with gunzipped body assertion

**Test** (update `tests/integration/flush.test.ts`):
Change `JSON.parse(requestInit.body)` to:
```ts
const decoded = await decodePayload({ body: requestInit.body, contentEncoding: 'gzip' });
```
Assert `decoded` deep-equals the expected envelope.

**Minimal implementation**: No source change needed.

---

### Slice 8 — `fault-isolation.test.ts` still compiles and passes

**Test** (update `tests/integration/fault-isolation.test.ts`):
Wherever `Dispatcher` is constructed directly, add `new Compressor()` as the second
argument. The `ThrowingExporter` must now accept `ExportPayload` instead of `Envelope`.

**Minimal implementation**: Update test fixtures only — `ThrowingExporter.export` signature.

---

### Slice 9 — Collector decodes gzip and logs the canonical envelope

**Manual verification** (no automated test for the sample-app collector):
Create `sample-app/collector.ts`. Run `npm run collector` alongside `npm run dev`
(once that script exists). Confirm the collector logs the decoded `Envelope` to stdout.

This is the "acceptance" check for criterion: "The collector decodes the body back to the
canonical `Envelope` and it matches what was sent."

---

## Collector Decode Mechanism

The `collector.ts` collector decodes exactly as follows:

1. `node:http` `createServer` receives the POST request.
2. Body chunks are accumulated into a single `Buffer`.
3. `req.headers['content-encoding']` is checked; if `'gzip'`, `node:zlib` `gunzip` is
   called on the raw buffer (promisified via `node:util` `promisify`).
4. The decompressed `Buffer` is converted to a UTF-8 string and parsed with `JSON.parse`.
5. The resulting object (the canonical `Envelope`) is printed to stdout with `JSON.stringify(..., null, 2)`.

No external dependency is required — only `node:http`, `node:zlib`, `node:util`.

## Verification Commands

```
npm run typecheck       # must exit 0 — all modified signatures must be consistent
npm test                # all existing tests pass; new compressor tests pass
npx jest tests/delivery/compressor.test.ts        # unit: compress, round-trip, fault
npx jest tests/delivery/http-exporter.test.ts     # unit: Content-Encoding header
npx jest tests/delivery/dispatcher.test.ts        # unit: envelope assembly via decode
npx jest tests/integration/log-line.test.ts       # integration: decoded envelope matches
npx jest tests/integration/flush.test.ts          # integration: gunzipped fetch body
npx jest tests/integration/fault-isolation.test.ts # no crash from compressor faults
```

All tests must pass with `FakeClock` and `InMemoryExporter` — no real network, no real
timers, no real sockets.

## Acceptance Criteria Coverage

| Criterion | Covered by |
|---|---|
| POST body is gzip + `Content-Encoding: gzip` | Slice 5 (`http-exporter.test.ts`) + Slice 6 (`log-line.test.ts` fetch-spy path) |
| Collector decodes back to canonical `Envelope` | Slice 9 (`collector.ts` manual run) |
| Round-trip test: gzip → gunzip yields original | Slice 2 (`compressor.test.ts`) |
| `Compressor` wired only in `createSdk`, injected | Slice 3 — `createSdk` is the only construction site |
| Determinism: `FakeClock`, no real timers/sockets | All slices use `FakeClock` + `InMemoryExporter` |
| Strongly typed, no comments, one thing per file, role-based names | All new/modified files |

## Review Order

Read the changes in this order to follow the data flow from types down to wiring and tests:

1. `src/delivery/export-payload.ts` — new type; the currency of the updated delivery seam
2. `src/delivery/compressor.ts` — produces `ExportPayload` from `Envelope`
3. `src/delivery/exporter.ts` — port now takes `ExportPayload`
4. `src/delivery/http-exporter.ts` — sends gzip body, sets `Content-Encoding`
5. `src/delivery/in-memory-exporter.ts` — stores `ExportPayload[]`
6. `src/delivery/dispatcher.ts` — injects `Compressor`; compress before export
7. `src/sdk.ts` — constructs `Compressor` in `createSdk`; passes to `Dispatcher`
8. `sample-app/collector.ts` — decodes the gzip body end-to-end
9. `tests/support/decode-payload.ts` — test helper; gunzip → JSON.parse
10. `tests/delivery/compressor.test.ts` — unit: compress, round-trip, fault isolation
11. `tests/delivery/http-exporter.test.ts` — updated assertions; `Content-Encoding` check
12. `tests/delivery/dispatcher.test.ts` — updated to wire `Compressor`; decode assertions
13. `tests/integration/log-line.test.ts` — decode via `decodePayload`; fetch-spy gunzip
14. `tests/integration/flush.test.ts` — gunzip body before `JSON.parse`
15. `tests/integration/fault-isolation.test.ts` — `ThrowingExporter` accepts `ExportPayload`
