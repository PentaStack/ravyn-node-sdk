# Plan: Issue 4 — `StdoutSource` + full integration test + sample-app demo

> Slice of [`../specs/phase-4-full-log-capture.md`](../specs/phase-4-full-log-capture.md).
> Issue: [`../issues/04-stdout-source-integration-demo.md`](../issues/04-stdout-source-integration-demo.md).
> Locked conventions: [`../issues/README.md`](../issues/README.md). Contract:
> [`../../../ARCHITECTURE.md`](../../../ARCHITECTURE.md) §9 (capture layer), §18 (testing).
> Builds on Issue 3 ([`./issue-03-structured-adapters-plan.md`](./issue-03-structured-adapters-plan.md)).
> **Final issue of Phase 4** — closes spec criteria #2 (Stdout leg), #5, #6, #9.

## Context

### What Issues 1+2+3 shipped (consumed here, on disk and committed)

- `src/types/attributes.ts` — `export type Attributes = Record<string, unknown>`.
- `src/model/log-record.ts` — `LogRecord extends TelemetryEvent { kind: 'log'; source: string;
  message: string; attributes?: Attributes }`. **`source` is required.**
- `src/capture/base-log-source.ts` — `abstract BaseLogSource implements LogSource`: Template
  Method `install()`/`dispose()` with the idempotence + double-install-warn guard; five
  `protected readonly` ctor fields (`sink`, `clock`, `service`, `environment`, `diagnostics`);
  `installed` is **`private`**; a `protected isInstalled(): boolean` accessor was added in Issue 3.
- `src/capture/sources/console-source.ts` — `extends BaseLogSource`; `doInstall` saves
  `console.log.bind(console)` into `private original!: typeof console.log` and patches
  `console.log`; `doDispose` restores it; `toLogRecord` emits a frozen record with
  `source: 'console'`, `attributes: undefined`. **This is the exact pattern `StdoutSource` mirrors.**
- `src/capture/sources/pino-source.ts` — `extends BaseLogSource` + public `write(chunk: string)`,
  gated on `isInstalled()`; module-local `isRecord` + `tryParseJson`; `doInstall`/`doDispose`
  no-ops; `toLogRecord` strips `msg`/`time`/`pid`/`hostname`/`level`, rest → `attributes`.
- `src/capture/sources/winston-source.ts` — **`extends Transport` from `winston-transport`**
  (Issue 3 escalated to Option A: real transport base, its own `installed` flag, its own
  `install()`/`dispose()`/`log(info, cb)`). It does **not** extend `BaseLogSource` and has **no**
  `isInstalled()` accessor — irrelevant to `StdoutSource`, which extends `BaseLogSource`.
- `src/foundation/load-order-guard.ts` — `detectEarlyLoad(cache, diagnostics)` scans `require.cache`.
- `src/sdk.ts` — `Sdk` has `pinoSource`/`winstonSource` fields, `bindSources(...)`,
  `getPinoDestination(): PinoSource | undefined`, `getWinstonTransport(): WinstonSource | undefined`.
  `createSdk` builds `consoleSource` (install), conditionally builds `pinoSource`/`winstonSource`
  keyed on `require.cache`, installs them, `bindSources`, guards `winston.add`, and disposes all
  sources + guards `winston.remove` in the `Lifecycle` `stopAccepting` closure.
- `tests/support/fake-sink.ts` — `FakeSink implements Sink` (`readonly events`, `emit`, `reset`).
- `tests/support/fake-clock.ts` — `FakeClock implements Clock` (`now()`, `advance()`).
- `tests/support/test-diagnostics.ts` — `TestDiagnostics extends Diagnostics` (`readonly warnings`,
  `readonly lines`, overridden `warn`); `tests/support/fake-diagnostics.ts` is the separate
  `testDiagnostics()` factory.
- `tests/capture/log-source-contract.test.ts` — exported `describeLogSourceContract(name, factory)`
  with four shared assertions; legs for `PinoSource`, `WinstonSource`, and `ConsoleSource` (the
  Console leg wrapped in a `describe` with `beforeEach`/`afterEach` that save/restore `console.log`).
- `tests/integration/structured-wiring.test.ts`, `tests/integration/log-line.test.ts`,
  `tests/integration/flush.test.ts` — `createSdk(config, { clock, exporter, signals, processErrors,
  processExit })` then fire, `await sdk.deliver()`, decode `exporter.payloads` with `decodePayload`.

### Exact current shapes Issue 4 builds on (verbatim, read from disk)

```ts
// src/capture/sources/console-source.ts  — THE pattern StdoutSource mirrors (patch a global)
export class ConsoleSource extends BaseLogSource {
  readonly name = 'console';
  private original!: typeof console.log;
  protected doInstall(): void {
    this.original = console.log.bind(console);
    console.log = (...parts: unknown[]): void => {
      guard(() => this.sink.emit(this.toLogRecord(parts)), (error) => this.diagnostics.record(error));
      this.original(...parts);
    };
  }
  protected doDispose(): void { console.log = this.original; }
  private toLogRecord(parts: unknown[]): LogRecord { /* frozen, source:this.name, attributes:undefined */ }
}
```

```ts
// src/capture/sources/pino-source.ts  — the tryParseJson + isRecord helpers to DUPLICATE
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function tryParseJson(chunk: string): Record<string, unknown> | null {
  try { const parsed: unknown = JSON.parse(chunk); return isRecord(parsed) ? parsed : null; }
  catch { return null; }
}
```

```ts
// src/sdk.ts  — the createSdk wiring tail Issue 4 extends (StdoutSource added LAST)
const consoleSource = new ConsoleSource(sdk, clock, config.service, config.environment, diagnostics);
consoleSource.install();
const pinoSource = hasModule(requireCache, /[/\\]pino[/\\]/) ? new PinoSource(...) : undefined;
const winstonSource = hasModule(requireCache, /[/\\]winston[/\\]/) ? new WinstonSource(...) : undefined;
pinoSource?.install();
winstonSource?.install();
sdk.bindSources(pinoSource, winstonSource);
if (winstonSource !== undefined) { const winstonModule = loadWinston(); guard(() => winstonModule?.add(winstonSource), ...); }
const sources: LogSource[] = [consoleSource, pinoSource, winstonSource].filter(isPresent);
// ...GlobalErrorHooks...
const lifecycle = new Lifecycle(['SIGTERM','SIGINT'], registrar, () => dispatcher.drainForShutdown(),
  shutdownTimeoutMs,
  () => { for (const s of sources) s.dispose(); /* + guarded winston.remove */ },
  () => batcher.stop(), diagnostics);
```

```ts
// src/foundation/guard.ts
export function guard<T>(work: () => T, onFault?: (error: unknown) => void): T | undefined
```

```ts
// tests/support/test-diagnostics.ts — Diagnostics.record writes to STDERR (not stdout); warn() too.
// => SDK faults + detectEarlyLoad warnings NEVER trip StdoutSource. InMemoryExporter.export only
//    pushes to an array — deliver() does zero stdout I/O. (Confirmed: src/foundation/diagnostics.ts
//    write target is process.stderr.write via createSdk; in-memory-exporter does array.push only.)
```

### Toolchain facts that shape this plan (verified)

- `pino@^9`, `winston@^3`, `winston-transport@^4.9` are installed as **devDependencies** (and
  optional `peerDependencies`). In the Jest CJS run they land in `require.cache` once the
  integration test imports them, so `createSdk` constructs both `PinoSource` and `WinstonSource`.
- `tsconfig.json`: `strict`, `noUncheckedIndexedAccess`, `moduleResolution: "Bundler"`,
  **`exactOptionalPropertyTypes` off** (so an explicit `attributes: undefined` — or simply omitting
  it, as `StdoutSource` does — satisfies `attributes?`). `noUnusedLocals` is **off**.
- `jest.config.cjs`: `roots: ['<rootDir>/tests']`, `testMatch: ['**/*.test.ts']` — the new
  `tests/capture/stdout-source.test.ts` and `tests/integration/full-log-capture.test.ts` are
  auto-discovered, no config change.
- `package.json` has `"type": "module"`, `"sideEffects": false`. tsup ships `src/` only.

### The single structural risk this issue must resolve up front

**Typing the `process.stdout.write` replacement with zero `as`/`any`.** `process.stdout.write` has
two overloads — `(buffer, cb?)` and `(str, encoding?, cb?)`. The spec's snippet
(`(chunk: unknown, ...args: unknown[]) => boolean` + `(original as Function)(...)`) violates
CLAUDE.md (`unknown`-rest is `any`-shaped; `as Function` is a banned cast). The replacement must
satisfy both overloads and forward to `this.original` matching a real overload — without a cast.
See Decision 1; it is the one item gated explicitly on `npm run typecheck`.

## Open Question (blocking) — console/stdout double-capture vs criterion #10

**Decide before implementing past Slice 7.** Installing `StdoutSource` in `createSdk` makes a plain
`console.log('x')` emit **two** events — a `console` record (from `ConsoleSource`) **and** a `stdout`
record (because `console.log` routes through `process.stdout.write`, **empirically confirmed under
Jest `testEnvironment: node`**). That breaks four existing exact-count integration tests
(`log-line`, `flush`, `interval-flush`, `shutdown-flush`) and therefore **acceptance criterion #10
("Issues 1–3 tests pass _unchanged_")**. Open Question 2 sanctions only Pino/Winston **JSON** dedup,
**not** console plain-text dedup — so this is a genuinely undecided product/design question, not a
doc-sync note. Options (present to the human; **do not silently pick**):

- **(A) Accept the duplicate; a human revises criterion #10.** `console.log` ingests both a
  `console` and a `stdout` event. Requires human sign-off (duplicate telemetry per `console.log` is
  a product decision) **and** updating the four existing tests' expected events — which contradicts
  #10 as currently written, so #10 itself must be rewritten by a human first. Plan's Slice 8 then
  updates the four tests.
- **(B) Suppress the stdout emit while inside a `ConsoleSource`-wrapped `console.log`.** A shared
  re-entrancy flag injected into both sources by `createSdk`: `ConsoleSource`'s wrapper sets the flag
  before calling the original `console.log` and clears it after; `StdoutSource.onWrite` still lets
  the original write happen but **skips emit** while the flag is set. Existing tests pass
  **unchanged** (satisfies #10); the new integration test (raw `process.stdout.write`, flag not set)
  still captures the `stdout` record. **Cost: touches the Issue-2 `ConsoleSource`** and adds a tiny
  shared collaborator (a mutable `{ active: boolean }` re-entrancy guard injected via `createSdk`,
  DI-clean). This is the option that keeps #10 literally true.
- **(C) The two sources are not both default-on.** A source toggle/config — but per-source disable
  is **Phase 9 / out of scope** (spec §out-of-scope), so this is not available in Issue 4.

**Discriminator:** is one `console.log` → two ingested events acceptable? If **yes**, a human must
rewrite #10 (option A). If **no**, implement the option-B re-entrancy guard (existing tests stay
unchanged). **The rest of this plan (StdoutSource itself, the contract leg, the new integration
test, the sample app) is independent of this choice** and can be built first; only Slice 8's
disposition and the possible `ConsoleSource` touch hinge on the answer. **Recommendation to the
human: option B** — keeps #10 honest and avoids shipping duplicate console telemetry; but flag,
do not assume.

## Key design decisions

### 1. The `process.stdout.write` replacement signature — explicit branch form, zero `as`/`any`

**Chosen primary shape** (assign to `process.stdout.write` inside `doInstall`):

```ts
private original!: typeof process.stdout.write;

protected doInstall(): void {
  this.original = process.stdout.write.bind(process.stdout);
  process.stdout.write = (
    chunk: string | Uint8Array,
    encodingOrCallback?: BufferEncoding | ((error?: Error | null) => void),
    callback?: (error?: Error | null) => void
  ): boolean => {
    guard(
      () => this.onWrite(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString()),
      (error) => this.diagnostics.record(error)
    );
    if (typeof encodingOrCallback === 'function') {
      return this.original(chunk, encodingOrCallback);
    }
    return this.original(chunk, encodingOrCallback, callback);
  };
}
```

- The `typeof encodingOrCallback === 'function'` branch is **load-bearing**: it lets each
  `this.original(...)` call match exactly one real overload (`(chunk, cb)` vs
  `(chunk, encoding?, cb?)`), so TypeScript resolves the call **without a cast**.
- **Decode non-string chunks via `Buffer.from(chunk).toString()`, NOT `String(chunk)`.** `String()`
  on a plain `Uint8Array` yields `"104,101,..."`; `Buffer.from(chunk).toString()` decodes the bytes
  to UTF-8 text (and accepts a `Buffer`, since `Buffer extends Uint8Array`). The spec's `String(chunk)`
  is wrong for the `Uint8Array` branch — this plan corrects it.
- `this.original = process.stdout.write.bind(process.stdout)` preserves the correct `this`, mirroring
  `ConsoleSource`'s `console.log.bind(console)`.

> **Gated on `npm run typecheck` (do not assert it compiles in this plan — verify it).** Try first
> the terser `Parameters<typeof process.stdout.write>` rest-form:
> `(...args: Parameters<typeof process.stdout.write>): boolean => { ...; return this.original(...args); }`.
> If the overload set rejects assignability (overload 1 puts a callback where the rest-tuple's
> position 2 expects `BufferEncoding`), **fall back to the explicit three-parameter branch form
> above** — it is the version this plan commits to. Whichever compiles clean and is `as`/`any`-free
> wins; the branch form is the safe default.

**Rejected — `(original as Function)(chunk, ...args)` (the spec snippet):** `as Function` is a banned
cast and `Function`'s call signature is `any`-typed, defeating type safety on the forward call.

**Rejected — one overloaded wrapper via a `typeof process.stdout.write` annotation on the arrow:**
TypeScript cannot assign an arrow literal to an overloaded function type without re-declaring every
overload signature; the branch form is simpler and casts-free.

### 2. `StdoutSource` extends `BaseLogSource` and mirrors `ConsoleSource` — NO `isInstalled()` gate

**Chosen:** `class StdoutSource extends BaseLogSource`. It patches a **global**
(`process.stdout.write`), exactly like `ConsoleSource` patches `console.log`. Therefore:

- `doInstall()` saves + replaces `process.stdout.write` (Decision 1).
- `doDispose()` restores `process.stdout.write = this.original`.
- `onWrite` does **not** check `isInstalled()`. After `dispose()`, the global is the unpatched
  original, so a subsequent `process.stdout.write('x\n')` never reaches the wrapper at all — the
  contract suite's "stops capturing after dispose()" leg passes for free, identical to `ConsoleSource`.

**Do not copy the Pino/Winston `isInstalled()` early-return.** That gate exists only because
`PinoSource.write`/`WinstonSource.log` are **direct public methods** that bypass any global patch and
would emit after dispose. `StdoutSource`'s emission path is the patched global itself, so restoring
the global is the dispose mechanism — a gate would be redundant and is omitted.

**Rejected — gate `onWrite` on `isInstalled()`:** redundant (dispose already unpatches the global)
and would diverge from the established `ConsoleSource` pattern for global-patching sources.

### 3. `tryParseJson` + `isRecord` are DUPLICATED module-local in `stdout-source.ts` (not shared yet)

**Chosen:** copy the exact `isRecord` + `tryParseJson` helper pair from `pino-source.ts` into
`stdout-source.ts` as module-local functions. Each source file stays self-contained per the
one-thing-per-file rule and Phase 4's "no premature sharing" posture.

**Why duplicate, not extract now.** Issue 3's plan explicitly deferred extraction:
*"promoting it to a shared module is an Issue-4 decision, made when the second consumer actually
lands."* The second consumer lands here. **But the rule is one-thing-per-file and no speculative
abstraction**; `StdoutSource` is the **only** new consumer in Issue 4, and `WinstonSource` does not
parse JSON. A two-consumer helper does not yet justify a shared module that both files must then
depend on — extraction couples two otherwise-independent adapter files. **Chosen: duplicate for
Issue 4.** If a **third** JSON-parsing source appears later (Bunyan, log4js, or the deferred
`fs.write` path), promote `isRecord` + `tryParseJson` to `src/capture/parse-json-line.ts` then and
refactor both `pino-source.ts` and `stdout-source.ts` to import it. Record this as a doc-sync /
backlog note (see Doc-sync notes) so the intent is not lost.

**Rejected — extract to `src/capture/parse-json-line.ts` now and import in both sources:** two
consumers is the threshold where extraction is *defensible* but not *mandatory*; the SDK's stated
preference (Issue 3 plan §Decision 5, CLAUDE.md "reuse over redeclaration applies to existing
duplication, not speculative use") is to wait for the duplication to prove stable. Duplicating two
tiny pure functions is cheaper to reason about than a new shared module + two new imports, and keeps
each source compilable in isolation.

**Rejected — import `tryParseJson` from `pino-source.ts`:** `pino-source.ts` does not export it
(module-local), and exporting an adapter's private helper to another adapter inverts the dependency
direction (one leaf source reaching into another). Forbidden by one-thing-per-file.

### 4. `isStructuredLogLine` — module-local pure predicate, the dedup heuristic

**Chosen:** a module-local pure function in `stdout-source.ts`:

```ts
function isStructuredLogLine(parsed: Record<string, unknown>): boolean {
  return 'msg' in parsed || ('message' in parsed && 'level' in parsed);
}
```

- `'msg' in parsed` → Pino-shaped (Pino's message key is `msg`).
- `'message' in parsed && 'level' in parsed` → Winston-shaped.
- `onWrite` calls `tryParseJson(text.trim())`; if the result is non-null **and**
  `isStructuredLogLine(parsed)` is `true`, it **skips** (no emit) — the structured adapter already
  captured that line. Otherwise it emits a raw-text `LogRecord`.

This is the spec's accepted Open Question 2 heuristic (locked convention 2). It dedups only
**JSON** lines that look like Pino/Winston output. **Plain text is never deduped** (see Decision 6).

**Rejected — inter-source coordination (a shared "already captured" registry):** the spec rejected
this (Open Question 2: "covers the common case with no inter-source communication"). A pure
predicate on the line's own shape is the locked design.

### 5. `StdoutSource.onWrite` and `toLogRecord` — frozen record, `source: 'stdout'`, no attributes

**Chosen:**

```ts
private onWrite(text: string): void {
  const parsed = tryParseJson(text.trim());
  if (parsed !== null && isStructuredLogLine(parsed)) {
    return;
  }
  this.sink.emit(this.toLogRecord(text));
}

private toLogRecord(text: string): LogRecord {
  return Object.freeze({
    kind: 'log',
    source: this.name,
    timestamp: this.clock.now(),
    message: text.trimEnd(),
    context: { service: this.service, environment: this.environment },
  });
}
```

- `message: text.trimEnd()` — strips the trailing `\n` (and any trailing whitespace) that
  `process.stdout.write('hello\n')` carries, so the record message is `'hello'` (criterion #5).
- **No `attributes` key at all** (not even `attributes: undefined`) — `StdoutSource` has no
  structured fields. With `exactOptionalPropertyTypes` off and `attributes?` optional, omitting the
  key is valid and is what the issue specifies ("no `attributes`"). The integration test asserts
  raw-stdout records have no/empty attributes accordingly.
- The split (`onWrite` decides skip-vs-emit; `toLogRecord` builds the frozen value) keeps one reason
  to change per method (SRP).

### 6. Console→stdout double-capture: a KNOWN, in-scope-as-designed limitation — flag, do not solve

In production, `console.log('x')` flows: patched `console.log` → emits `source:'console'` → calls the
original `console.log` → which writes to `process.stdout.write` → patched wrapper → `onWrite('x\n')`
→ `tryParseJson('x')` is `null` → **emits a second record `source:'stdout'`**. Plain text is not
deduped (`isStructuredLogLine` only matches Pino/Winston **JSON**), so `console.log` produces two
records when both `ConsoleSource` and `StdoutSource` are installed.

**Whether this duplicate is acceptable is a BLOCKING Open Question** (see "## Open Question
(blocking)" above) — it is **not** sanctioned by Open Question 2 (which covers only Pino/Winston
**JSON** dedup) and it breaks criterion #10. Do **not** assume it is intended. Two consequences hold
regardless of how the Open Question resolves:

- **The integration test must NOT call `console.log`** — fire only the three direct/raw paths
  (`pinoSource.write`, `winstonSource.log`, raw `process.stdout.write`) so the assertion is exactly
  3 events (Decision/Slice below). Calling `console.log` would add a `console` record (and, under
  option A, a `stdout` duplicate) and break the count.
- **Do not attempt an ad-hoc console dedup inside `StdoutSource`** — if the Open Question resolves to
  option B, the dedup is a shared re-entrancy guard wired by `createSdk` across both sources, not a
  guess inside `onWrite`.

### 7. `createSdk` — `StdoutSource` constructed and installed LAST (catch-all ordering)

**Chosen:** in `createSdk`, after `winstonSource?.install()` and `sdk.bindSources(...)` (and the
guarded `winston.add`), before `GlobalErrorHooks`:

```ts
const stdoutSource = new StdoutSource(sdk, clock, config.service, config.environment, diagnostics);
stdoutSource.install();
const sources: LogSource[] = [consoleSource, pinoSource, winstonSource, stdoutSource].filter(isPresent);
```

- `StdoutSource` is **always** constructed (no peer-dep detection — it patches a Node built-in that
  is always present), and added **last** in the `sources` array. This matches ARCHITECTURE §9
  "structured-first, fallback-last": the byte-level catch-all installs after the structured adapters
  so structured lines are captured structurally and only the leftovers fall through to stdout.
- `stdoutSource` joins the `sources` array, so the existing `Lifecycle` `stopAccepting` closure
  (`for (const s of sources) s.dispose()`) disposes it alongside the others — **no Lifecycle change**.
- `isPresent` keeps the array `LogSource[]` (`stdoutSource` is always present, so it always survives
  the filter; the filter exists for the conditional pino/winston entries).

**Ordering vs `ConsoleSource`.** `consoleSource.install()` already ran earlier; installing
`StdoutSource` after it means both patches are live. The install order does not affect correctness
(each patch wraps whatever the global currently is and forwards to it) — it affects only the
documented "catch-all last" intent and the double-capture note in Decision 6.

**Rejected — conditionally constructing `StdoutSource` (detect a flag):** there is nothing to
detect; `process.stdout` always exists. Unconditional construction matches the issue ("StdoutSource
is always installed last as the catch-all").

### 8. Integration test (`full-log-capture.test.ts`) — real `createSdk`, InMemoryExporter, three direct/raw fires

**Chosen setup** (mirrors `log-line.test.ts` + `structured-wiring.test.ts`):

```ts
const clock = new FakeClock(1000);
const exporter = new InMemoryExporter();
const config = resolveConfig({ dsn: 'https://key@ingest.pentastack.io/1', service: 'checkout', environment: 'test' });
const sdk = createSdk(config, {
  clock, exporter,
  signals: new FakeProcessSignals(),
  processErrors: new FakeProcessErrors(),
  processExit: new FakeProcessExit(),
});
```

- **`require.cache` will contain pino + winston** because the test file imports them at the top
  (`import pino from 'pino'` / `import winston from 'winston'`) — guaranteeing `createSdk` constructs
  `PinoSource` and `WinstonSource`. Assert they are present (`sdk.getPinoDestination()` /
  `sdk.getWinstonTransport()` are defined) before firing, so a detection regression fails loudly
  rather than silently dropping events.
- **Fire exactly three paths (no `console.log`, per Decision 6):**
  1. Pino: `sdk.getPinoDestination()?.write(JSON.stringify({ level: 30, time: 1, pid: 1, hostname: 'h', msg: 'pino message', userId: 'u-1' }))`
     — `userId` is the non-standard field that makes `attributes` non-empty (criterion #9).
  2. Winston: `sdk.getWinstonTransport()?.log({ message: 'winston message', level: 'info', orderId: 'o-9' }, () => undefined)`
     — `orderId` makes `attributes` non-empty. (`WinstonSource.log` signature confirmed:
     `log(info: Record<string, unknown>, callback: () => void)`.)
  3. Raw stdout: `process.stdout.write('raw log\n')` — non-JSON, so `StdoutSource` emits
     `source:'stdout'`, `message:'raw log'`.
- `await sdk.deliver()` to flush the dispatcher; then decode `exporter.payloads` with `decodePayload`
  (or read events from the in-memory exporter's stored envelope) and assert **exactly 3** events.
- **Assertions:** three records with `source` values `'pino'`, `'winston'`, `'stdout'`; Pino record
  has non-empty `attributes` containing `userId`; Winston record has non-empty `attributes`
  containing `orderId`; **no `stdout` duplicate** for the Pino/Winston writes (there is none, because
  those writes go through the sources' direct methods, not `process.stdout.write` — Decision 8 / the
  issue's "key thing to plan #4").
- **`afterEach` restores BOTH `console.log` AND `process.stdout.write`** (createSdk patches both;
  the raw `process.stdout.write('raw log\n')` goes through the live patch, and Jest's end-of-run
  output must not hit a stale wrapper). Save both in `beforeEach`, restore in `afterEach`. Also
  `jest.restoreAllMocks()` if any spy is used.

> **Why no double-capture from the Pino/Winston writes (issue key-thing #4).** `PinoSource.write(line)`
> emits directly to the Sink; it does **not** call `process.stdout.write`. `WinstonSource.log(info,cb)`
> likewise emits directly. Only the raw `process.stdout.write('raw log\n')` traverses `StdoutSource`.
> So firing Pino/Winston via their direct methods produces no `stdout` duplicate — the count is a
> clean 3. (In a real app, `pino(sdk.getPinoDestination())` routes Pino's serialized line into
> `PinoSource.write`, again bypassing `process.stdout.write`.)

**Rejected — drive Pino/Winston through real `pino()` / `winston.createLogger()` loggers in the
integration test:** the issue's sequence fires the **sources' direct methods**
(`sdk.getPinoDestination()!.write(pinoLine)`, `sdk.getWinstonTransport()!.log(winstonInfo, cb)`),
which is deterministic and avoids real logger formatting/transport timing. The sample app (Slice 7)
demonstrates the real-logger path; the integration test asserts the wiring + dedup contract.

### 9. Contract-suite Stdout leg — restore `process.stdout.write` at the describe-block level

**Chosen:** append a `makeStdoutSourceUnderTest` factory and wrap its
`describeLogSourceContract('StdoutSource', ...)` call in a `describe` block whose `beforeEach`/
`afterEach` save and restore `process.stdout.write` — **exactly** how the existing `ConsoleSource`
leg guards `console.log`:

```ts
function makeStdoutSourceUnderTest(): LogSourceUnderTest {
  const sink = new FakeSink();
  const diagnostics = new TestDiagnostics();
  const source = new StdoutSource(sink, new FakeClock(1000), 'checkout', 'test', diagnostics);
  return { source, sink, diagnostics, trigger: () => { process.stdout.write('test\n'); } };
}

describe('StdoutSource', () => {
  let originalWrite: typeof process.stdout.write;
  beforeEach(() => { originalWrite = process.stdout.write; });
  afterEach(() => { process.stdout.write = originalWrite; });
  describeLogSourceContract('StdoutSource', makeStdoutSourceUnderTest);
});
```

- The trigger `process.stdout.write('test\n')` runs **after** `source.install()` (the shared suite
  always calls `install()` then `trigger()`), so the patched wrapper fires and emits one record.
- The save/restore at the describe level is the **entire** cleanup needed: it prevents a leaked patch
  from a failed/aborted test and stops Jest's own end-of-run stdout output from hitting a stale
  wrapper. No per-write filtering, no recursion guard — within a synchronous test body nothing else
  writes to stdout between `install()` and the assertion (Diagnostics writes to **stderr**;
  `InMemoryExporter` does no I/O), so the counts are deterministic.
- All four shared assertions hold: capture-after-install (1 event), double-install-warns (1 event +
  1 warning, from `BaseLogSource`), **stops-after-dispose** (dispose restores the global → trigger
  hits the unpatched original → 0 events, Decision 2), re-enable-after-dispose+install (1 event).

This completes the contract suite across all four implementations (spec criterion #2).

## Exact typed interfaces / signatures (final shapes)

### `src/capture/sources/stdout-source.ts` (NEW)

```ts
import { guard } from '../../foundation/guard';
import { LogRecord } from '../../model/log-record';
import { BaseLogSource } from '../base-log-source';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function tryParseJson(chunk: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(chunk);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function isStructuredLogLine(parsed: Record<string, unknown>): boolean {
  return 'msg' in parsed || ('message' in parsed && 'level' in parsed);
}

export class StdoutSource extends BaseLogSource {
  readonly name = 'stdout';
  private original!: typeof process.stdout.write;

  protected doInstall(): void {
    this.original = process.stdout.write.bind(process.stdout);
    process.stdout.write = (
      chunk: string | Uint8Array,
      encodingOrCallback?: BufferEncoding | ((error?: Error | null) => void),
      callback?: (error?: Error | null) => void
    ): boolean => {
      guard(
        () => this.onWrite(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString()),
        (error) => this.diagnostics.record(error)
      );
      if (typeof encodingOrCallback === 'function') {
        return this.original(chunk, encodingOrCallback);
      }
      return this.original(chunk, encodingOrCallback, callback);
    };
  }

  protected doDispose(): void {
    process.stdout.write = this.original;
  }

  private onWrite(text: string): void {
    const parsed = tryParseJson(text.trim());
    if (parsed !== null && isStructuredLogLine(parsed)) {
      return;
    }
    this.sink.emit(this.toLogRecord(text));
  }

  private toLogRecord(text: string): LogRecord {
    return Object.freeze({
      kind: 'log',
      source: this.name,
      timestamp: this.clock.now(),
      message: text.trimEnd(),
      context: { service: this.service, environment: this.environment },
    });
  }
}
```

> `private original!: typeof process.stdout.write` — definite-assignment `!` mirrors
> `ConsoleSource`'s `private original!: typeof console.log` (assigned in `doInstall`, which
> `BaseLogSource.install()` always runs before any write). `doDispose` does not null it (matches
> `ConsoleSource`, which just reassigns the global; the issue text says "clears the reference" but
> `ConsoleSource` does not, and `typeof process.stdout.write` is non-nullable — keeping the field
> assigned avoids an `undefined` union the type does not allow). The global is restored either way.

### `src/sdk.ts` (MODIFIED — add `StdoutSource` last)

```ts
import { StdoutSource } from './capture/sources/stdout-source';
// ...
// after: winstonSource?.install(); sdk.bindSources(pinoSource, winstonSource); guarded winston.add
const stdoutSource = new StdoutSource(sdk, clock, config.service, config.environment, diagnostics);
stdoutSource.install();
const sources: LogSource[] = [consoleSource, pinoSource, winstonSource, stdoutSource].filter(isPresent);
// ...existing Lifecycle stopAccepting closure already does: for (const s of sources) s.dispose();
```

The existing `const sources: LogSource[] = [consoleSource, pinoSource, winstonSource].filter(isPresent);`
line is **replaced** by the four-element version above (stdout appended last). Nothing else in
`createSdk` changes; the `Lifecycle` teardown already iterates `sources`.

### `tests/capture/log-source-contract.test.ts` (MODIFIED — add Stdout leg)

Append the import, factory, and guarded `describe` block from Decision 9. No change to the existing
`describeLogSourceContract` helper or the Pino/Winston/Console legs.

### `tests/capture/stdout-source.test.ts` (NEW) — unit tests (see Slices 1–4)

### `tests/integration/full-log-capture.test.ts` (NEW) — integration test (see Slice 6)

### `sample-app/index.ts` (MODIFIED — Pino + Winston + raw stdout demo, see Slice 7)

## TDD sequence (red → green → refactor; typecheck clean at every slice boundary)

> Determinism: `FakeClock`, `FakeSink`, `TestDiagnostics`, `InMemoryExporter`,
> `FakeProcessSignals`/`Errors`/`Exit` only. No real network, no real timers. Every test that
> patches a global saves it in `beforeEach` and restores it in `afterEach`. New files are
> auto-discovered by `jest.config.cjs`.

---

### Slice 0 — typecheck gate for the wrapper signature

**Pre-work (de-risks every later slice).** Create `src/capture/sources/stdout-source.ts` with the
Decision 1 + Decision 5 final shape. Run **`npm run typecheck`** immediately. This is the one item
carrying real implementation risk (overload assignability + zero `as`/`any`). If the explicit
branch form does not compile clean, adjust per Decision 1's gated note (try the `Parameters<>`
rest-form; otherwise keep the branch form and fix the forwarding call until `typecheck` is green).
**Do not proceed until `npm run typecheck` passes.**

**Verify:** `npm run typecheck` clean. (No test yet — Slice 1 drives behavior.)

---

### Slice 1 — plain text → `LogRecord` with `source:'stdout'`, `message` trimmed

**RED.** `tests/capture/stdout-source.test.ts` — wrap all cases in a `describe` with
`beforeEach`/`afterEach` saving/restoring `process.stdout.write`:

```ts
it('captures plain text as a stdout LogRecord with trimmed message', () => {
  const sink = new FakeSink();
  const source = new StdoutSource(sink, new FakeClock(1234), 'checkout', 'prod', new TestDiagnostics());
  source.install();
  process.stdout.write('hello\n');
  expect(sink.events).toHaveLength(1);
  expect(sink.events[0]).toMatchObject({ kind: 'log', source: 'stdout', timestamp: 1234, message: 'hello' });
  expect(Object.isFrozen(sink.events[0])).toBe(true);
});
```

Run → fails (Slice 0 created the file but not yet wired? It is wired — so this should compile and
pass once `install()` patches the global). If `stdout-source.ts` absent it fails to compile.

**GREEN.** `stdout-source.ts` from Slice 0 already satisfies this. Re-run → passes.

**REFACTOR.** None.

---

### Slice 2 — Pino-shaped & Winston-shaped JSON → NO emit (dedup)

**RED.** Add:

```ts
it('skips Pino-shaped JSON (msg present) to avoid double-capture', () => {
  const sink = new FakeSink();
  const source = new StdoutSource(sink, new FakeClock(0), 'c', 't', new TestDiagnostics());
  source.install();
  process.stdout.write(JSON.stringify({ msg: 'x', time: 1 }) + '\n');
  expect(sink.events).toHaveLength(0);
});

it('skips Winston-shaped JSON (message + level present)', () => {
  const sink = new FakeSink();
  const source = new StdoutSource(sink, new FakeClock(0), 'c', 't', new TestDiagnostics());
  source.install();
  process.stdout.write(JSON.stringify({ message: 'x', level: 'info' }) + '\n');
  expect(sink.events).toHaveLength(0);
});
```

Run → passes with the Slice 0 `isStructuredLogLine` guard.

**GREEN.** No change. **REFACTOR.** None.

---

### Slice 3 — malformed JSON → captured as raw text

**RED.** Add:

```ts
it('captures malformed JSON as raw text', () => {
  const sink = new FakeSink();
  const source = new StdoutSource(sink, new FakeClock(0), 'c', 't', new TestDiagnostics());
  source.install();
  process.stdout.write('{bad\n');
  expect(sink.events).toHaveLength(1);
  expect(sink.events[0]).toMatchObject({ source: 'stdout', message: '{bad' });
});
```

Run → passes (`tryParseJson('{bad')` returns `null` → emits raw).

**GREEN.** No change. **REFACTOR.** None.

---

### Slice 4 — dispose restores the global; force-throw → original still writes, no throw into caller

**RED.** Add:

```ts
it('restores process.stdout.write after dispose()', () => {
  const before = process.stdout.write;
  const source = new StdoutSource(new FakeSink(), new FakeClock(0), 'c', 't', new TestDiagnostics());
  source.install();
  expect(process.stdout.write).not.toBe(before);
  source.dispose();
  expect(process.stdout.write).toBe(before);
});

it('always writes the original text even when the sink throws, and never throws into the caller', () => {
  const written = jest.fn(() => true);
  process.stdout.write = written as typeof process.stdout.write;
  const diagnostics = new TestDiagnostics();
  const throwingSink: Sink = { emit: () => { throw new Error('boom'); } };
  const source = new StdoutSource(throwingSink, new FakeClock(0), 'c', 't', diagnostics);
  source.install();
  expect(() => process.stdout.write('payload\n')).not.toThrow();
  expect(written).toHaveBeenCalledWith('payload\n');
  expect(diagnostics.errorCount).toBe(1);
});
```

> The throwing-sink test sets `process.stdout.write` to a `jest.fn(() => true)` **before**
> `install()`, so `StdoutSource` saves the mock as `this.original`. The patched wrapper runs
> `onWrite` (which throws → `guard` swallows → `diagnostics.record` bumps `errorCount`) and then
> **always** forwards to `this.original` (the mock), proving pass-through with zero real stdout
> output. The describe-level `afterEach` restores the real `process.stdout.write`.
> The lone `as typeof process.stdout.write` is in a **test** (assigning a mock to an overloaded
> global), permitted — CLAUDE.md's no-`as` rule governs production `src/`. If even the test should
> avoid it, use `jest.spyOn(process.stdout, 'write').mockImplementation(() => true)` before
> `install()` and assert on the spy instead.

Run → fails to compile if `Sink` import missing; otherwise passes with the Slice 0 implementation.

**GREEN.** No `src/` change (the Decision 1 wrapper always forwards to `this.original`). Add the
`Sink` import to the test. Re-run → passes.

**REFACTOR.** None.

---

### Slice 5 — Contract leg: `StdoutSource` passes `describeLogSourceContract`

**RED/GREEN.** Append `makeStdoutSourceUnderTest` + the guarded `describe('StdoutSource', ...)` block
(Decision 9) to `tests/capture/log-source-contract.test.ts`. Run
`npx jest tests/capture/log-source-contract.test.ts`. All four assertions pass for the Stdout leg:

- **captures after install** — `install()` then `process.stdout.write('test\n')` → 1 event.
- **double-install warns** — `BaseLogSource` warns once; still 1 event.
- **stops after dispose** — `dispose()` restores the unpatched global → trigger never reaches the
  wrapper → 0 events (Decision 2).
- **re-enable after dispose+install** — second `install()` re-patches → trigger → 1 event.

**REFACTOR.** None. Confirm the describe-level `process.stdout.write` save/restore is present so the
leg does not leak the patch into the Pino/Winston/Console legs.

---

### Slice 6 — Integration: Pino + Winston + raw stdout → InMemoryExporter, exactly 3 events

**RED.** `tests/integration/full-log-capture.test.ts` (Decision 8 setup). Save/restore **both**
`console.log` and `process.stdout.write` in `beforeEach`/`afterEach`. Import `pino` and `winston` at
the top so they are in `require.cache`:

```ts
it('captures Pino, Winston, and raw stdout writes as three distinct LogRecords', async () => {
  const clock = new FakeClock(1000);
  const exporter = new InMemoryExporter();
  const config = resolveConfig({ dsn: 'https://key@ingest.pentastack.io/1', service: 'checkout', environment: 'test' });
  const sdk = createSdk(config, {
    clock, exporter,
    signals: new FakeProcessSignals(), processErrors: new FakeProcessErrors(), processExit: new FakeProcessExit(),
  });

  const dest = sdk.getPinoDestination();
  const transport = sdk.getWinstonTransport();
  expect(dest).toBeDefined();
  expect(transport).toBeDefined();

  dest?.write(JSON.stringify({ level: 30, time: 1, pid: 1, hostname: 'h', msg: 'pino message', userId: 'u-1' }));
  transport?.log({ message: 'winston message', level: 'info', orderId: 'o-9' }, () => undefined);
  process.stdout.write('raw log\n');

  await sdk.deliver();

  const decoded = await decodePayload(exporter.payloads[0] ?? fail());   // or read single stored envelope
  const events = /* decoded.events */;
  expect(events).toHaveLength(3);
  const bySource = new Map(events.map((e) => [e.source, e]));
  expect(bySource.get('pino')).toMatchObject({ message: 'pino message', attributes: { userId: 'u-1' } });
  expect(bySource.get('winston')).toMatchObject({ message: 'winston message', attributes: { orderId: 'o-9' } });
  expect(bySource.get('stdout')).toMatchObject({ message: 'raw log' });
});
```

> **Event-count caveat to handle.** The three fires must produce **exactly** 3 events. Risks to
> design around in the test: (a) do **not** call `console.log` (Decision 6 — it would add a console
> record + a stdout duplicate); (b) the raw `process.stdout.write('raw log\n')` is the only stdout
> path that should emit — confirm no Diagnostics/exporter stdout write sneaks in between the fires
> and `deliver()` (none does: Diagnostics → stderr; InMemoryExporter → array push). If `deliver()`
> serializes into one payload, read `decoded.events`; if events span multiple payloads, flatten them.
> Assert the **set** of sources is `{pino, winston, stdout}` and the total is 3.

Run → fails to compile (`full-log-capture.test.ts` absent) then, once written, must pass with the
Slice 0 `StdoutSource` + Issue-3 wiring + the Slice-7 `createSdk` `StdoutSource` addition.

**GREEN.** Requires the `createSdk` change (add `StdoutSource` last — `src/sdk.ts`, Decision 7 /
the `## Exact typed interfaces` `src/sdk.ts` block). Make that edit, then re-run → passes.

**REFACTOR.** None.

---

### Slice 7 — `sample-app/index.ts` demo: Pino + Winston + raw stdout

**Not a unit test — a runnable demo** (criterion #9 demo). Update `sample-app/index.ts` to, after
`init(...)` and before the deliberate crash:

```ts
import { init } from '../src/index';
import { getSdk } from '../src/index';   // or whatever the facade exposes; see note
import pino from 'pino';
import winston from 'winston';

init({ dsn: '...', service: 'sample-app', environment: 'development' });

// Pino — route Pino's serialized line into the SDK's destination IF available:
const destination = /* sdk.getPinoDestination() */;
if (destination !== undefined) {
  const log = pino(destination);
  log.info({ userId: 'u-1' }, 'pino structured log');
}

// Winston — createSdk already called winston.add(winstonSource); the default logger reaches it:
winston.info('winston structured log', { orderId: 'o-9' });

// Raw stdout — caught by StdoutSource:
process.stdout.write('raw log\n');

console.log('app started');
throw new Error('deliberate crash — crash capture demo');
```

> **Facade access caveat (resolve at implementation, flag here).** `sample-app/index.ts` currently
> calls only `init(config)` from `src/index.ts`; it has **no handle to the `Sdk` instance**, so
> `sdk.getPinoDestination()` is not reachable through the present facade. Inspect `src/index.ts`:
> if `init` returns the `Sdk` (or a getter exists), use it; **otherwise the Pino demo line is
> conditional on a facade accessor that may not exist yet**. Two compliant options, decided at
> implementation: **(a)** if `init` already returns the sdk, `const sdk = init(config)` and use
> `sdk.getPinoDestination()`; **(b)** if not, demo Winston (auto-wired via `winston.add` in
> `createSdk`) + raw stdout only, and add the Pino line behind whatever accessor `index.ts` exposes
> — **do not widen the public facade in this issue** (facade surface is a Phase-9 concern, spec
> §out-of-scope). The sample app is a demo, not a graded test; keep it to what the existing facade
> supports plus the always-available raw `process.stdout.write` + Winston paths. Verify by running
> `npm run dev` + `npm run collector` and observing `pino`/`winston`/`stdout` `source` values arrive
> (manual demo check, not part of `npm test`).

**Verify:** `npm run dev` + `npm run collector` shows the records (manual). The deliberate crash at
the end still demonstrates crash capture (Phase 3, unchanged).

---

### Slice 8 — Regression gate

Not a new test. `npm run typecheck` then `npm test` then `npm run build`. The full Phase 1/2/3 +
Issue 1/2/3 suite must pass unchanged. Spot-confirm:

- `tests/capture/log-source-contract.test.ts` — all four legs (Console, Pino, Winston, **Stdout**)
  green; the Stdout describe-block save/restore did not leak the `process.stdout.write` patch into
  the other legs (run order independence).
- `tests/integration/log-line.test.ts`, `structured-wiring.test.ts`, `flush.test.ts` — still green;
  `createSdk` adding `StdoutSource` last does not change the `console.log`-only envelopes (those
  tests do not assert on a `stdout` record; if `log-line.test.ts`'s `console.log('hello')` now also
  produces a `stdout` duplicate — Decision 6 — **check whether that test asserts exact event count**;
  it currently asserts `events: [ ...single console record... ]` with `toEqual`, which would now also
  contain a `stdout` record and **break**). **This is the critical regression to verify** — see the
  Regression-risk note below.
- `tests/integration/uncaught-exception.test.ts` / `unhandled-rejection.test.ts` — error envelopes
  unchanged (errors do not write to stdout).
- `npm run build` (tsup) clean — `stdout-source.ts` imports no peer dep.

> **BLOCKING regression conflict — resolve via the Open Question below BEFORE implementing
> (do not silently choose).** Wiring `StdoutSource` into `createSdk` makes plain `console.log('x')`
> produce **two** ingested events: `console.log` → original `console.log` → `process.stdout.write`
> (**empirically confirmed to route this way under Jest `testEnvironment: node`** — probe: a
> patched `process.stdout.write` is hit exactly once per `console.log`) → patched wrapper →
> `onWrite('x\n')` → `tryParseJson` null → a second `stdout` record. Every existing integration test
> that builds a real SDK, calls `console.log`, and asserts the **exact** event array/count breaks.
> **Blast radius (enumerated, verified — four files):**
> `tests/integration/log-line.test.ts` (`events: [console]` via `toEqual`),
> `tests/integration/flush.test.ts` (`events: [console]` via `toEqual`),
> `tests/integration/interval-flush.test.ts` (`events: [console]` via `toEqual`),
> `tests/integration/shutdown-flush.test.ts` (`events: [console, console]` via `toEqual`).
>
> **This collides head-on with acceptance criterion #10 ("All Phase 1/2/3 and Issues 1–3 tests pass
> _unchanged_").** You cannot satisfy "unchanged" by editing those tests. Open Question 2 sanctions
> only **Pino/Winston JSON** dedup via `isStructuredLogLine` — it says **nothing** about console
> plain-text double-capture; framing two ingested events per `console.log` as "designed per OQ2" is
> an over-extension. For a telemetry SDK, one `console.log` → two events is a defect, not a
> documented limitation (the issue author pointedly used raw `process.stdout.write`, **not**
> `console.log`, in the new integration test — a signal the duplicate is unintended). **This is a
> human-decision Open Question, surfaced by the plan, not resolved inside it** — see
> "## Open Question (blocking)" below. The implementer must NOT proceed past Slice 7 until it is
> decided, because the chosen option determines whether Slice 8's job is "leave the four tests
> untouched" (option B) or "a human has revised #10" (option A).

## File list

### New files

| Path | Contents |
|---|---|
| `src/capture/sources/stdout-source.ts` | `StdoutSource extends BaseLogSource` — patches `process.stdout.write` (Decision 1 branch-form wrapper), module-local `isRecord`/`tryParseJson`/`isStructuredLogLine`, `onWrite` dedup + raw emit, `doDispose` restores global |
| `tests/capture/stdout-source.test.ts` | Slices 1–4 — plain text, Pino/Winston dedup, malformed JSON, dispose-restores-global, force-throw pass-through |
| `tests/integration/full-log-capture.test.ts` | Slice 6 — real `createSdk` + `InMemoryExporter`; Pino/Winston direct + raw stdout → exactly 3 records, correct `source`, non-empty Pino/Winston attributes, no stdout duplicate |

### Modified files

| Path | Change |
|---|---|
| `src/sdk.ts` | Import `StdoutSource`; construct + `install()` it **last** (after winston, before hooks); append `stdoutSource` to the `sources` array (Lifecycle teardown already disposes the array) |
| `tests/capture/log-source-contract.test.ts` | Add `makeStdoutSourceUnderTest` + `describe('StdoutSource', ...)` block guarding `process.stdout.write` save/restore (completes the four-impl suite) |
| `sample-app/index.ts` | Add Pino (if facade exposes a destination), Winston, and raw `process.stdout.write('raw log\n')` demo lines (Slice 7 caveat on facade access) |
| `src/capture/sources/console-source.ts` | **ONLY if the blocking Open Question resolves to option B** — `ConsoleSource` sets/clears a shared injected re-entrancy guard around the original `console.log` call so `StdoutSource` skips emit during console output (keeps the four existing tests unchanged, satisfies #10). Not touched under option A. |
| `tests/integration/{log-line,flush,interval-flush,shutdown-flush}.test.ts` | **ONLY under option A** (human has rewritten #10) — update expected events to include the `stdout` duplicate. **Under option B these stay unchanged.** Gated on the blocking Open Question. |

### Untouched (explicitly verified)

- `src/capture/base-log-source.ts` — `StdoutSource` consumes the Issue-3 `isInstalled()`/ctor as-is;
  no base change (the global-patch dispose path needs no gate, Decision 2).
- `src/capture/sources/pino-source.ts`, `winston-source.ts` — consumed as-is; `tryParseJson`
  duplicated into `stdout-source.ts`, not extracted (Decision 3).
- `src/foundation/load-order-guard.ts`, `src/foundation/lifecycle.ts` — unchanged (`StdoutSource`
  joins the existing `sources` array; `Lifecycle` signature untouched).
- `src/model/log-record.ts`, `src/types/attributes.ts` — Issue-1 shapes consumed.
- `tests/support/*` — `FakeSink`, `FakeClock`, `TestDiagnostics`, `FakeProcessSignals/Errors/Exit`,
  `decodePayload`, `InMemoryExporter` consumed as-is.

## Acceptance gate

Run, in order; all must pass:

```
npm run typecheck      # tsc --noEmit — StdoutSource wrapper compiles with zero any/as (Slice 0 gate)
npm test               # jest — full suite green (Phase 1/2/3 + Issue 1/2/3 regression + new specs)
npm run build          # tsup — ESM + CJS + .d.ts clean; no new runtime dep
```

Targeted runs used while developing:

```
npm run typecheck                                         # Slice 0 — wrapper overload assignability
npx jest tests/capture/stdout-source.test.ts             # Slices 1–4
npx jest tests/capture/log-source-contract.test.ts       # Slice 5 — four assertions × Stdout leg (+ Console/Pino/Winston)
npx jest tests/integration/full-log-capture.test.ts      # Slice 6 — three-source end-to-end, exactly 3 records
npx jest tests/integration/log-line.test.ts tests/integration/flush.test.ts tests/integration/interval-flush.test.ts tests/integration/shutdown-flush.test.ts   # Slice 8 — the four console.log exact-count tests; pass UNCHANGED under option B, updated only under option A
npm run dev   # + npm run collector                      # Slice 7 — manual demo, source values arrive
```

### Acceptance-criteria coverage

| Issue criterion | Covered by |
|---|---|
| `StdoutSource.doInstall()` patches `process.stdout.write`; the original write always fires regardless of SDK errors — spec #6 | Decision 1 (always forwards to `this.original`) + Slice 4 (force-throw pass-through) |
| Plain `process.stdout.write('x\n')` → `LogRecord` `source:'stdout'`, `message:'x'`; Pino-shaped JSON does NOT duplicate — spec #5 | Slice 1 (plain text trimmed) + Slice 2 (Pino/Winston dedup) + Decision 4 (`isStructuredLogLine`) |
| After `dispose()`, `process.stdout.write` is the original; subsequent writes do not reach the Sink — spec #6 | Slice 4 (restore assertion) + Slice 5 contract "stops after dispose" + Decision 2 |
| `describeLogSourceContract` passes for `StdoutSource` — spec #2 (Stdout leg completes all four impls) | Slice 5 + Decision 9 (describe-level `process.stdout.write` save/restore) |
| `full-log-capture.test.ts` asserts 3 distinct records, correct `source`, non-empty Pino/Winston `attributes`, no stdout double-capture for structured writes — spec #9 | Slice 6 + Decision 8 (direct-method fires bypass `process.stdout.write`) |
| `StdoutSource` installed last in `createSdk`; all four sources disposed in Lifecycle teardown | Decision 7 + `src/sdk.ts` edit (append to `sources`, existing teardown iterates it) |
| Sample app: `npm run dev` + `npm run collector` shows Pino/Winston/raw-stdout records — spec #9 demo | Slice 7 (facade-access caveat resolved at implementation) |
| `npm run build` + `npm run typecheck` clean — spec #1 | Slice 0 gate + Acceptance gate; `stdout-source.ts` imports no peer dep |
| All Phase 1/2/3 + Issues 1–3 tests pass **unchanged** — spec #10 | **BLOCKED on the Open Question.** Option B (re-entrancy guard) satisfies #10 literally — the four `console.log` integration tests stay unchanged. Option A breaks #10 as written and needs a human to revise #10. Slice 8 regression gate + the blocking Open Question section |
| Strongly typed (no `any`/`as`), no comments, one thing per file | All new/modified `src/` files vs CLAUDE.md; narrowing only via the `isRecord` type-guard predicate and `typeof` branches — no casts |

> **Doc-sync notes (flag, do not act here):**
> 1. **Console→stdout double-capture is a BLOCKING Open Question, not a doc note.** Plain-text
>    `console.log` would produce both a `console` and a `stdout` record; this is **not** covered by
>    Open Question 2 (Pino/Winston JSON only) and breaks criterion #10 across four integration tests
>    (`log-line`, `flush`, `interval-flush`, `shutdown-flush`). See "## Open Question (blocking)" —
>    a human decides option A (accept duplicate, rewrite #10) vs option B (re-entrancy guard, tests
>    unchanged). Record the chosen boundary in ARCHITECTURE §9 at doc-sync **after** the decision.
> 2. **`tryParseJson` + `isRecord` duplicated** in `stdout-source.ts` (second consumer). Promote to
>    `src/capture/parse-json-line.ts` only when a third JSON-parsing source lands (Decision 3).
> 3. **Spec snippet vs implementation for the wrapper.** Spec §Code Style shows
>    `(chunk: unknown, ...args: unknown[])` + `(original as Function)(...)`; the implementation uses
>    the typed branch form (Decision 1) to honor no-`as`/no-`any`. Known, intentional divergence.
> 4. **`String(chunk)` → `Buffer.from(chunk).toString()`** for non-string chunks (correct
>    `Uint8Array` decoding). Spec divergence, intentional.
> 5. **`doDispose` does not null `original`** (the issue text says "clears the reference"); matches
>    `ConsoleSource` and the non-nullable `typeof process.stdout.write` type. Intentional.

## Review Order

Read the change top-to-bottom (leaf source → composition root → contract → unit → integration → demo):

1. `src/capture/sources/stdout-source.ts` — `StdoutSource`: wrapper (Decision 1), dedup `onWrite`, frozen `toLogRecord`, dispose restores the global
2. `src/sdk.ts` — `createSdk` constructs + installs `StdoutSource` last; appends it to the disposed `sources` array
3. `tests/capture/log-source-contract.test.ts` — Stdout leg against the shared four assertions (describe-level `process.stdout.write` save/restore)
4. `tests/capture/stdout-source.test.ts` — plain text, Pino/Winston dedup, malformed JSON, dispose-restore, force-throw pass-through
5. `tests/integration/full-log-capture.test.ts` — Pino + Winston + raw stdout → exactly 3 records, correct sources, non-empty attributes, no duplicate
6. `src/capture/sources/console-source.ts` (option B only) — sets/clears the shared re-entrancy guard so `StdoutSource` skips emit during console output
7. `tests/integration/{log-line,flush,interval-flush,shutdown-flush}.test.ts` — verify they pass **unchanged** under option B; updated for the stdout duplicate only under option A (blocking Open Question)
8. `sample-app/index.ts` — Pino/Winston/raw-stdout demo lines
