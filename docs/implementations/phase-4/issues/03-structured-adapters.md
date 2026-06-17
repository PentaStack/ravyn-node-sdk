# Issue 3 — `PinoSource` + `WinstonSource` + load-order guard + `createSdk` wiring

**Type:** AFK · **Slice of** `docs/implementations/phase-4/specs/phase-4-full-log-capture.md`

## What to build

Both structured adapters, the load-order guard, and their full wiring in the composition
root. By the end of this issue, a sample app that creates `pino(sdk.getPinoDestination())`
or uses the default Winston logger captures structured log fields in the `Dispatcher`.

**`PinoSource`** (`src/capture/sources/pino-source.ts`):

- Extends `BaseLogSource`. `doInstall()` and `doDispose()` are no-ops (Pino writes to this
  object as a destination; it is always ready once constructed).
- `write(chunk: string): void` — Pino calls this with serialized NDJSON lines. Wraps the
  body in `guard()`. Calls a module-local `tryParseJson(chunk)` helper; if null (invalid
  JSON), returns silently. Otherwise extracts `msg` → `message`, discards `time`/`pid`/
  `hostname`/`level`, emits the rest as `attributes`. Builds a frozen `LogRecord` with
  `source: 'pino'` and `timestamp` from the injected `Clock`.
- The source is a valid Pino stream destination: it has a `write` method and can be passed
  directly to Pino as its second argument: `pino(options, pinoSource)` or `pino(pinoSource)`.

**`WinstonSource`** (`src/capture/sources/winston-source.ts`):

- Extends `BaseLogSource` and `winston-transport`'s `Transport` base class (peer dep).
- `doInstall()` is a no-op; `doDispose()` is a no-op — `createSdk` calls `winston.add(this)`
  and `winston.remove(this)` directly (wiring stays in the composition root).
- `log(info: Record<string, unknown>, callback: () => void): void` — Winston calls this for
  each log entry. Wraps SDK work in `guard()`; always calls `callback()` regardless (even if
  the sink throws). Strips `info.message` → `message`, strips the `[Symbol.for('level')]`
  internal symbol and `level`/`splat` Winston internals; remaining keys → `attributes`.
  Builds a frozen `LogRecord` with `source: 'winston'`.

**`detectEarlyLoad`** (`src/foundation/load-order-guard.ts`):

- Pure function: `detectEarlyLoad(cache: Record<string, unknown> | undefined, diagnostics: Diagnostics): void`.
- If `cache` is `undefined` (ESM / no `require.cache`) — returns silently.
- Checks `Object.keys(cache)` for paths matching `/[/\\]pino[/\\]/` and `/[/\\]winston[/\\]/`.
  Emits a `diagnostics.warn(...)` for each match found.
- Zero side effects beyond the warn call.

**`createSdk` wiring** (`src/sdk.ts`):

- Calls `detectEarlyLoad(require?.cache, diagnostics)` early in `createSdk`, before source
  construction.
- Conditionally constructs `PinoSource` and `WinstonSource` if their peer deps are detected
  in `require.cache` (same patterns as `detectEarlyLoad`). Calls `winston.add(winstonSource)`
  using a dynamic `require('winston')` guarded in a try/catch.
- Adds `getPinoDestination(): PinoSource` and `getWinstonTransport(): WinstonSource` methods
  to `Sdk` (not on the `index.ts` facade — keeps the public surface minimal; advanced users
  access these via the `Sdk` instance returned from `createSdk` or by casting).
- All four sources are `dispose()`d in the `Lifecycle` teardown sequence.

**Contract suite extended:**

`describeLogSourceContract` runs against `PinoSource` and `WinstonSource`. The factory for
each constructs the source with a `FakeSink`, `FakeClock`, `TestDiagnostics`; the trigger
for `PinoSource` is `source.write(validPinoJsonLine)`; for `WinstonSource` it is
`source.log({ message: 'x', level: 'info', [Symbol.for('level')]: 'info' }, cb)`.

**Unit tests:**

- `tests/capture/pino-source.test.ts` — valid Pino NDJSON → correct `message`, `attributes`,
  `source: 'pino'`; multiple fields stripped; invalid JSON → no emit, no throw; `write`
  inside `guard` (force-throw sink → handler returns, no propagation).
- `tests/capture/winston-source.test.ts` — `log(info, cb)` → correct mapping; `cb()` called
  even if sink throws; Winston internal `[Symbol.for('level')]` and `splat` absent from
  `attributes`.
- `tests/foundation/load-order-guard.test.ts` — fake cache with pino path → warning; no
  matching path → no warning; `undefined` cache → no warning, no throw.

## Acceptance criteria

- [ ] `PinoSource.write(pinoJsonLine)` produces a frozen `LogRecord` with `source: 'pino'`,
  correct `message`, `attributes` carrying non-standard Pino fields, and no `msg`/`time`/
  `pid`/`hostname`/`level` in `attributes` — spec criterion #3.
- [ ] `WinstonSource.log(info, cb)` produces a frozen `LogRecord` with `source: 'winston'`,
  correct `message`, `attributes` without `level`/`splat`/`[Symbol.for('level')]`, and always
  calls `cb()` — spec criterion #4.
- [ ] `detectEarlyLoad` emits a `Diagnostics` warning for pino/winston keys found in the
  supplied cache; no warning and no throw for absent keys or `undefined` cache — spec
  criterion #7.
- [ ] `Sdk` exposes `getPinoDestination()` and `getWinstonTransport()` methods; `createSdk`
  conditionally constructs and wires both sources when peer deps are in `require.cache`.
- [ ] `describeLogSourceContract` passes for `PinoSource` and `WinstonSource` — spec
  criterion #2 (Pino and Winston legs).
- [ ] All source-level `guard()` wrapping verified: force-throw sink → neither adapter
  throws into its caller (Pino / Winston); `callback()` always fires in `WinstonSource`.
- [ ] `npm run build` and `npm run typecheck` are clean; pino/winston imported as type-only
  dev deps, never as runtime hard deps.
- [ ] All Phase 1/2/3 and Issue 2 tests pass unchanged — spec criteria #1, #10.
- [ ] Strongly typed (no `any`, no `as`), no comments, one thing per file.

## Blocked by

Issue 2 — `BaseLogSource` + `ConsoleSource` refactor + contract suite scaffold.
