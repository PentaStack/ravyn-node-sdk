# Spec: Phase 4 — Full Log Capture

> Status: **DRAFT — awaiting human approval.** This is the Specify phase only. No Plan,
> Tasks, or implementation until this spec is approved. Companion to
> [`../../../ARCHITECTURE.md`](../../../ARCHITECTURE.md) (the contract) and
> [`../../../ROADMAP.md`](../../../ROADMAP.md) Phase 4 (the scope). Builds directly on the
> Phase 3 error-capture layer
> ([`../../phase-3/specs/phase-3-errors.md`](../../phase-3/specs/phase-3-errors.md)).

## Objective

Capture **every logger**, not just `console`. Phase 3 gave us reliable delivery and crash
reporting. Phase 4 completes the logs signal by adding three more sources — `PinoSource`,
`WinstonSource`, and `StdoutSource` (byte-level fallback) — behind a shared `BaseLogSource`
Template Method base that eliminates the install/dispose bookkeeping scattered across each
source today.

The headline demo: a sample app logging via Pino, logging via Winston, **and** writing via a
hand-rolled `process.stdout.write` call all arrive at the collector, structured where the
logger supports it (Pino/Winston fields → `attributes`) and raw otherwise. A contract test
suite runs against all four `LogSource` implementations for free.

**User:** the SDK author (us), validating that structured adapters preserve fields and the
stdout fallback catches everything else. **Success:** Phase 4 success criteria below all pass.

**In scope (ROADMAP Phase 4):**

- `BaseLogSource` — Template Method base: `install()`/`dispose()` with the "already
  installed?" guard (idempotent, warns on double-install) and two abstract hooks
  `doInstall()` / `doDispose()` for subclasses to fill.
- `ConsoleSource` refactored to extend `BaseLogSource` (removes its own install/dispose
  bookkeeping, keeps the `console.log` patch logic in `doInstall`/`doDispose`).
- `PinoSource` — Pino-compatible writable destination: receives serialized Pino NDJSON lines,
  parses each into a `LogRecord` with `attributes` carrying non-standard fields.
- `WinstonSource` — Winston `Transport` subclass: `log(info, callback)` receives Winston log
  objects; maps `info.message` → `message` and the rest of `info` → `attributes`.
- `StdoutSource` — byte-level fallback: patches `process.stdout.write` to intercept writes
  that slipped past the structured adapters; tries JSON parse, extracts `message` and
  `attributes` if it parses, falls back to raw string as `message`.
- `LogRecord` extended: add `attributes?: Attributes` and `source: string` to carry
  structured fields and the originating source name.
- `Attributes` named type (`Record<string, unknown>`) in `src/types/`.
- Load-order guard: a pure `detectEarlyLoad(cache, diagnostics)` function called at `init()`
  that inspects `require.cache` for known logger module paths (pino, winston) and, if found,
  emits a `Diagnostics` warning — because a logger constructed before the SDK installed its
  adapter may have cached the original `stdout.write` or already opened a stream.
- Contract test suite for `LogSource` — one shared suite, run against all four implementations.

**Already shipped (consumed, not rebuilt):** `ConsoleSource` (refactored, not replaced) ·
`GlobalErrorHooks` + `parseStack` + `toErrorEvent` + `ErrorEvent`/`StackFrame` · entire
delivery layer (`EventQueue`, `Batcher`, `Compressor`, `RetryPolicy`, `CircuitBreaker`,
`Dispatcher`) · `guard()`/`guardAsync()` · `Clock` · `Diagnostics` · `Lifecycle` ·
`ProcessSignals`/`ProcessErrors`/`ProcessExit` ports · `Sdk` (the `Sink`) · pass-through
`Pipeline` · `Dsn` · `Envelope`/`TelemetryEvent`/`EventContext` model · sample app + collector.

**Explicitly out of scope (deferred):** request context (`traceId`/`spanId`) → Phase 5 ·
`ContextEnricher` / `LevelFilter` / `RateSampler` / `PiiRedactor` → Phase 5 / 8 · `LogLevel`
on `LogRecord` (see Open Question 1) → Phase 8 · Express/NestJS integrations → Phase 5 ·
traces (6) · metrics (7) · TLS enforcement / full `resolveConfig` precedence → Phase 8 ·
subpath exports / `NoopLogger` wiring → Phase 9 · worker-thread `StdoutSource` → Phase 9
(see Open Question 5) · additional adapters (Bunyan, log4js) → on demand behind the port.

## Tech Stack

- **Language:** TypeScript, `strict` mode. Zero-tolerance rules from
  [`../../../CLAUDE.md`](../../../CLAUDE.md) apply (no `any`/`as`, no comments, one thing per
  file, role-based names, SOLID, derive with `Pick`/`Omit`/`Partial`).
- **Runtime:** Node 18+. `StdoutSource` uses `process.stdout.write`; `detectEarlyLoad` uses
  `require.cache` (CJS only — see Open Question 4).
- **Build:** tsup — dual ESM + CJS + `.d.ts` (unchanged).
- **Test:** Jest (unchanged).
- **New `peerDependencies` (optional):** `pino` (any v7+), `winston` (any v3+). Never hard
  deps. If absent the sources simply are not installed; the contract suite skips them
  conditionally.
- **Runtime dependencies:** still **none** (all adapter logic lives in the SDK; peer dep
  types imported as `devDependencies` for authoring).

## Commands

```
Build:        npm run build          # tsup → dist/ (ESM + CJS + .d.ts)
Type-check:   npm run typecheck      # tsc --noEmit
Test:         npm test               # jest
Single test:  npx jest <path> -t "<test name>"
Dev app:      npm run dev            # tsx sample-app/index.ts
Collector:    npm run collector      # tsx sample-app/collector.ts
```

> Unchanged from Phase 1-3. `npm run typecheck` remains the standing static gate.

## Project Structure

Files follow `ARCHITECTURE.md` §6, §9, scoped to what Phase 4 ships. **New** files are
marked; **(extended)** means an existing file gains new code; **(refactored)** means the file
shrinks because `BaseLogSource` absorbs the duplicated logic.

```
src/
  index.ts                           # + detectEarlyLoad() call in init()           (extended)
  sdk.ts                             # + PinoSource, WinstonSource, StdoutSource
                                     #   conditionally wired in createSdk           (extended)
  types/
    attributes.ts                    # Attributes = Record<string, unknown>          (NEW)
  model/
    log-record.ts                    # + attributes?: Attributes, source: string     (extended)
    telemetry-event.ts               # unchanged
    error-event.ts                   # unchanged
    stack-frame.ts                   # unchanged
  capture/
    log-source.ts                    # unchanged (interface: name, install, dispose)
    sink.ts                          # unchanged
    base-log-source.ts               # Template Method: install/dispose + doInstall/doDispose (NEW)
    sources/
      console-source.ts              # extends BaseLogSource; strips own install/dispose (refactored)
      pino-source.ts                 # Pino NDJSON destination → LogRecord           (NEW)
      winston-source.ts              # Winston Transport → LogRecord                 (NEW)
      stdout-source.ts               # process.stdout.write patch → LogRecord        (NEW)
  foundation/
    load-order-guard.ts              # detectEarlyLoad(cache, diagnostics): void     (NEW)
    ...                              # unchanged

sample-app/
  index.ts                           # + Pino logger, Winston logger, raw stdout.write demo (extended)
  collector.ts                       # unchanged

tests/
  capture/
    log-source-contract.test.ts      # contract suite: shared assertions per LogSource impl (NEW)
    console-source.test.ts           # existing tests; now run via contract suite    (updated)
    pino-source.test.ts              # Pino-specific: NDJSON parse, attributes, name (NEW)
    winston-source.test.ts           # Winston-specific: level/message/meta mapping  (NEW)
    stdout-source.test.ts            # raw string capture, JSON intercept, disposed  (NEW)
  foundation/
    load-order-guard.test.ts         # detectEarlyLoad with fake cache entries       (NEW)
  integration/
    full-log-capture.test.ts         # Pino + Winston + raw stdout → in-memory exporter (NEW)
  support/
    fake-sink.ts                     # records emitted events for contract suite     (NEW)
```

> `PinoSource` and `WinstonSource` are conditionally wired in `createSdk` only when the
> respective peer dep is detected in `require.cache`. `StdoutSource` is always installed last
> as the catch-all (see Open Question 2 for the double-capture mitigation strategy).

## Code Style

One real snippet each for the patterns that appear for the first time in Phase 4.

**`BaseLogSource` — Template Method:**

```ts
export abstract class BaseLogSource implements LogSource {
  abstract readonly name: string;
  private installed = false;

  constructor(
    protected readonly sink: Sink,
    protected readonly clock: Clock,
    protected readonly service: string,
    protected readonly environment: string,
    protected readonly diagnostics: Diagnostics
  ) {}

  install(): void {
    if (this.installed) {
      this.diagnostics.warn(`${this.name} source already installed — skipping`);
      return;
    }
    this.doInstall();
    this.installed = true;
  }

  dispose(): void {
    if (!this.installed) return;
    this.doDispose();
    this.installed = false;
  }

  protected abstract doInstall(): void;
  protected abstract doDispose(): void;
}
```

**`WinstonSource` — Winston transport hook:**

```ts
import Transport from 'winston-transport';

export class WinstonSource extends BaseLogSource {
  readonly name = 'winston';

  protected doInstall(): void {
    // winston.add(this) called by createSdk, not here — wiring stays in composition root
  }

  protected doDispose(): void {
    // winston.remove(this) called by createSdk teardown
  }

  log(info: Record<string, unknown>, callback: () => void): void {
    guard(
      () => this.sink.emit(this.toLogRecord(info)),
      (error) => this.diagnostics.record(error)
    );
    callback();
  }

  private toLogRecord(info: Record<string, unknown>): LogRecord {
    const { message, level, [Symbol.for('level')]: _sym, ...rest } = info;
    return Object.freeze({
      kind: 'log',
      source: this.name,
      timestamp: this.clock.now(),
      message: typeof message === 'string' ? message : String(message),
      attributes: Object.keys(rest).length > 0 ? rest : undefined,
      context: { service: this.service, environment: this.environment },
    });
  }
}
```

**`PinoSource` — Pino NDJSON destination:**

```ts
export class PinoSource extends BaseLogSource {
  readonly name = 'pino';

  write(chunk: string): void {
    guard(
      () => {
        const parsed = tryParseJson(chunk);
        if (parsed === null) return;
        this.sink.emit(this.toLogRecord(parsed));
      },
      (error) => this.diagnostics.record(error)
    );
  }

  protected doInstall(): void {}
  protected doDispose(): void {}

  private toLogRecord(entry: Record<string, unknown>): LogRecord {
    const { msg, time: _time, pid: _pid, hostname: _host, level: _lvl, ...rest } = entry;
    return Object.freeze({
      kind: 'log',
      source: this.name,
      timestamp: this.clock.now(),
      message: typeof msg === 'string' ? msg : String(msg ?? ''),
      attributes: Object.keys(rest).length > 0 ? rest : undefined,
      context: { service: this.service, environment: this.environment },
    });
  }
}
```

`PinoSource` does not override `install()`/`dispose()` — the `BaseLogSource` guard runs but
the hooks are no-ops because Pino writes to this object as a stream destination; it is
always "ready" once constructed. The user wires Pino to write to it: `pino(pinoSource)`.
See Open Question 3 for the composition root's role.

**`StdoutSource` — byte-level fallback:**

```ts
export class StdoutSource extends BaseLogSource {
  readonly name = 'stdout';
  private original: typeof process.stdout.write | undefined;

  protected doInstall(): void {
    const original = process.stdout.write.bind(process.stdout);
    this.original = original;
    process.stdout.write = (chunk: unknown, ...args: unknown[]): boolean => {
      guard(
        () => this.onWrite(typeof chunk === 'string' ? chunk : String(chunk)),
        (error) => this.diagnostics.record(error)
      );
      return (original as Function)(chunk, ...args);
    };
  }

  protected doDispose(): void {
    if (this.original) {
      process.stdout.write = this.original;
      this.original = undefined;
    }
  }

  private onWrite(text: string): void {
    const parsed = tryParseJson(text.trim());
    if (parsed !== null && isStructuredLogLine(parsed)) return; // structured adapter handles it
    this.sink.emit(Object.freeze({
      kind: 'log',
      source: this.name,
      timestamp: this.clock.now(),
      message: text.trimEnd(),
      context: { service: this.service, environment: this.environment },
    }));
  }
}
```

`isStructuredLogLine(parsed)` is a pure predicate that returns `true` when the JSON blob
looks like Pino output (`'msg' in parsed`) or Winston output (`'message' in parsed &&
'level' in parsed`) — preventing `StdoutSource` from double-capturing lines that a
structured adapter already handled. See Open Question 2.

**`detectEarlyLoad` — load-order guard:**

```ts
export function detectEarlyLoad(
  cache: Record<string, unknown>,
  diagnostics: Diagnostics
): void {
  const known = [
    { id: 'pino', pattern: /[/\\]pino[/\\]/ },
    { id: 'winston', pattern: /[/\\]winston[/\\]/ },
  ];
  for (const { id, pattern } of known) {
    if (Object.keys(cache).some((key) => pattern.test(key))) {
      diagnostics.warn(
        `${id} was loaded before init() — loggers created before SDK init may miss capture`
      );
    }
  }
}
```

Called from `init()` in `index.ts` immediately after `resolveConfig`, before `createSdk`.
In ESM environments `require.cache` may be undefined; the guard short-circuits silently (see
Open Question 4).

## Testing Strategy

- **Framework:** Jest. Tests mirror `src/`. Peer deps (`pino`, `winston`) are installed as
  `devDependencies` so the test runner always has them; the runtime opt-in path (peer dep
  absent) is covered by a separate conditional skip in the contract suite.
- **Contract suite** (`log-source-contract.test.ts`) — the Phase 4 trigger for writing one:
  `LogSource` now has four implementations. The contract asserts the port's behavioral
  guarantee for every impl:
  - `install()` followed by a relevant log emission reaches the `Sink`.
  - Calling `install()` twice emits a diagnostic warning and does not double-register.
  - `dispose()` stops further emissions; subsequent writes pass through without reaching the Sink.
  - After `dispose()`, calling `install()` again re-enables capture.
  Each implementation runs the same shared suite by passing a factory into a shared
  `describeLogSourceContract(name, factory)` helper.
- **Unit tests per source:**
  - `pino-source.test.ts` — valid Pino NDJSON line → correct `message`, `attributes`,
    `source: 'pino'`; multi-line chunk; invalid JSON → no emit, no throw.
  - `winston-source.test.ts` — Winston `log(info, cb)` → correct mapping; `cb()` always
    called (even if sink throws); Winston internal `[Symbol.for('level')]` stripped from attributes.
  - `stdout-source.test.ts` — plain text → captured; Pino-shaped JSON → skipped (structured
    adapter handles it); Winston-shaped JSON → skipped; malformed JSON → captured as raw.
  - `load-order-guard.test.ts` — fake `require.cache` with pino path → warning emitted; no
    pino path → no warning; ESM environment (`cache === undefined`) → no throw.
- **Integration test** (`full-log-capture.test.ts`) — builds a real `Sdk` with in-memory
  exporter and all four sources installed; fires one Pino log, one Winston log, one raw
  `process.stdout.write` → asserts three `LogRecord` events reach the exporter with correct
  `source` values and, for Pino/Winston, non-empty `attributes`.
- **Determinism:** no real network, no real timers. `FakeSink` records emitted events in an
  array for assertions. `PinoSource` and `WinstonSource` tests construct the source with a
  `FakeSink` and call `write()` / `log()` directly; no actual Pino/Winston logger required in
  unit tests.
- **Coverage:** 85% program-wide target (ARCHITECTURE.md §18).
- **No regressions:** all Phase 1/2/3 tests pass unchanged.

## Boundaries

**Always:**

- Follow `ARCHITECTURE.md` §9: structured adapters first, `StdoutSource` last; `BaseLogSource`
  owns install/dispose bookkeeping; subclasses only implement the library-specific hook.
- Strongly typed, no comments, one thing per file, role-based names. `Attributes` is a named
  type; never write `Record<string, unknown>` inline more than once.
- Wrap every sink emission inside `guard()` (already in `BaseLogSource` callsites via each
  source's `doInstall` body); a bad log line must never crash the source adapter.
- `LogRecord` objects are frozen value objects: `Object.freeze(...)` before emit.
- `PinoSource.write()` and `WinstonSource.log()` must **not** throw into the caller (Pino /
  Winston); use `guard()` around all SDK work inside these methods.
- `StdoutSource.doInstall()` must call `original(chunk, ...args)` regardless of whether the
  SDK work succeeds — the original write must always happen.
- `detectEarlyLoad` is a pure side-effect-free check plus a diagnostic warning; it does not
  prevent init or throw.
- Wire all sources in `createSdk` only; `BaseLogSource` subclasses never reach for globals.
- `npm run typecheck` and `npm test` clean before any commit.

**Ask first:**

- Adding any runtime dependency (Phase 4 target: still **zero** runtime deps).
- Changing the `LogSource` interface signature (e.g., adding `install(sink)` vs. constructor
  injection — see Open Question 6).
- Adding `LogLevel` to `LogRecord` now vs. deferring to Phase 8 (Open Question 1).
- Making `StdoutSource` also patch `fs.write`/`fs.writeSync` in Phase 4 (vs. Phase 9 —
  Open Question 5).
- Changing the dedup strategy for `StdoutSource` (Open Question 2).
- Adding a config option to disable individual sources or the load-order guard.

**Never:**

- Add Phase 5+ machinery here (OTel context, request context, `ContextEnricher`,
  `LevelFilter`, `RateSampler`, PII redaction, Express integration).
- Let a source throw into its host logger (`console`, Pino, Winston) or into `process.stdout`.
- Emit the same log line twice (the `StdoutSource` dedup guard must be present and tested).
- Capture the DSN / public key in any `attributes` field.
- Register Pino/Winston adapters as hard imports — use dynamic detection via `require.cache`.
- Call `new` on Pino or Winston inside any source class body; all wiring is in `createSdk`.

## Success Criteria

1. `npm run build` and `npm run typecheck` are clean (zero type errors).
2. **`BaseLogSource` contract:** all four sources (`ConsoleSource`, `PinoSource`,
   `WinstonSource`, `StdoutSource`) pass `describeLogSourceContract` — install/dispose
   idempotence, double-install warning, capture-then-dispose lifecycle — asserted by
   `log-source-contract.test.ts`.
3. **Pino capture:** `PinoSource.write(pinoJsonLine)` produces a `LogRecord` with
   `source: 'pino'`, correct `message`, and `attributes` carrying non-`msg`/`time`/`pid`
   Pino fields — asserted by `pino-source.test.ts`.
4. **Winston capture:** `WinstonSource.log(info, cb)` produces a `LogRecord` with
   `source: 'winston'`, correct `message`, `attributes` without Winston internals, and always
   calls `cb()` — asserted by `winston-source.test.ts`.
5. **StdoutSource capture:** a plain `process.stdout.write('hello\n')` produces a `LogRecord`
   with `source: 'stdout'` and `message: 'hello'`; a Pino-shaped JSON write does **not**
   produce a duplicate event — asserted by `stdout-source.test.ts`.
6. **Original write preserved:** `StdoutSource` installed → `process.stdout.write('x')` still
   writes `'x'` to the real/patched stdout; disposing restores the original function.
7. **Load-order warning:** `detectEarlyLoad` emits a `Diagnostics` warning when pino/winston
   appear in the supplied cache; emits no warning and does not throw when neither appears or
   when the cache is undefined (ESM) — asserted by `load-order-guard.test.ts`.
8. **`LogRecord` schema:** every source emits frozen `LogRecord` objects with the extended
   shape (`source`, `attributes?`) — no `any`, no non-frozen objects.
9. **Integration (the headline demo):** `full-log-capture.test.ts` builds a real `Sdk` with
   in-memory exporter + all four sources; fires Pino, Winston, and raw stdout writes; asserts
   three distinct `LogRecord`s reach the exporter with correct `source` values.
10. **No regressions:** all Phase 1/2/3 tests pass unchanged; `ConsoleSource` behavior is
    unchanged after refactor to `BaseLogSource`.

## Open Questions

These need a human decision before or at approval.

1. **`LogLevel` on `LogRecord` in Phase 4?** Pino and Winston both carry a level in their
   log objects. Deferring `LogLevel`/`LevelFilter` to Phase 8 means the `attributes` map
   carries the raw level string for now (e.g., `{ level: 'info' }` from Winston).
   **Recommendation: defer.** Introducing `LogLevel` here without `LevelFilter` or
   `minLevel` config adds an enum with no consumer. Include it when `LevelFilter` lands (Phase
   8) and add it to both `LogRecord` and `ErrorEvent` together to keep the model consistent.
   (Pino/Winston level stays in `attributes` until then — field survives the pipeline.)

2. **`StdoutSource` double-capture dedup strategy.** If `PinoSource` is installed and the
   user writes `pino(process.stdout)` (the default), both `PinoSource` and `StdoutSource`
   see the same JSON bytes. The spec proposes `isStructuredLogLine(parsed)` — a pure
   predicate that returns `true` for Pino-shaped JSON (`'msg' in parsed`) or Winston-shaped
   JSON (`'message' in parsed && 'level' in parsed`) — causing `StdoutSource` to skip such
   lines. **Recommendation: adopt this heuristic** for Phase 4. It covers the common case
   with no inter-source communication. Flagging because it is heuristic: exotic custom JSON
   shapes could be either skipped (false positive) or double-captured (false negative). Accept
   the trade-off; revisit if a real consumer hits it.

3. **`PinoSource` wiring: who calls `pino(pinoSource)`?** `PinoSource.doInstall()` is a
   no-op — it cannot attach itself to a Pino logger it does not know about. Three options:
   - **(A) User explicit:** after `init()`, user creates `pino(sdk.getPinoDestination())`
     (requires a new facade method or a documented API). Simple, gives the user control.
   - **(B) Auto-detect singleton:** in `createSdk`, if pino is in `require.cache`, require it
     and call `pino.root.addStream(pinoSource)` (if pino exposes a root logger — it does not
     by default). Fragile.
   - **(C) Composition root returns sources:** `createSdk` returns `{ sdk, pinoSource }` so
     the user can wire Pino at startup: `pino(pinoSource)`.
   **Recommendation: option (A)** — add `getPinoDestination()` (and `getWinstonTransport()`)
   to the `Sdk` class (not the public facade, to keep the facade minimal) so advanced users
   can wire their loggers. Document in the sample app. Defers until Phase 5's full API
   surface review if preferred.

4. **Load-order guard in ESM.** `require.cache` does not exist in pure ESM (`import`
   statements). The guard short-circuits silently when `require` is undefined.
   **Recommendation: accept the limitation for Phase 4** (CJS is still primary; ESM users
   get no warning but are not broken). Revisit with an import-meta-resolve approach if there
   is a real ESM-first consumer.

5. **`StdoutSource` — `fs.write`/`fs.writeSync` patch.** `ARCHITECTURE.md` §9 lists both
   `process.stdout.write` and `fs.write`/`fs.writeSync` as the two write paths. Patching
   `fs.write(fd, ...)` for `fd === 1` (stdout fd) would catch a class of native addons and
   C-extension loggers. **Recommendation: defer to Phase 9.** Patching `fs.write` requires
   patching a Node built-in, which interacts with worker threads and native bindings in
   ways that need careful testing. `process.stdout.write` covers the overwhelmingly common
   case. Flag it here so the architecture doc stays honest and the work is not forgotten.

6. **`LogSource` interface: `install()` vs. `install(sink: Sink)`.** `ARCHITECTURE.md` §8
   shows `install(sink: Sink)` on the interface, but the existing `ConsoleSource` (and this
   spec's `BaseLogSource`) takes `Sink` via constructor injection — consistent with principle
   3 (DI everywhere, wiring only in `createSdk`). **Recommendation: keep constructor
   injection, leave the interface as `install(): void`.** The diagram was illustrative; DI
   via constructor is stricter and already established in Phase 1. No interface change needed.
   Update `ARCHITECTURE.md` §8's diagram note to clarify this at doc sync time.
