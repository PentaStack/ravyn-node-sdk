# Issue 4 — `StdoutSource` + full integration test + sample-app demo

**Type:** AFK · **Slice of** `docs/implementations/phase-4/specs/phase-4-full-log-capture.md`

## What to build

The byte-level catch-all — `StdoutSource` — plus the headline integration test that proves
all four sources work together, and the updated sample app that demos the "done when" from
the ROADMAP.

**`StdoutSource`** (`src/capture/sources/stdout-source.ts`):

- Extends `BaseLogSource`.
- `doInstall()`: saves `process.stdout.write`, then replaces it with a wrapper that (1) runs
  the intercept inside `guard()`, (2) always calls the original write regardless. The wrapper
  must preserve the `process.stdout.write` call signature exactly so callers receive the
  correct return value.
- `doDispose()`: restores the saved `process.stdout.write`; clears the reference.
- Intercept logic (`private onWrite(text: string): void`):
  - Attempts `tryParseJson(text.trim())`.
  - If JSON is valid and `isStructuredLogLine(parsed)` returns `true` — skip (the structured
    adapter handles it). No `LogRecord` emitted.
  - Otherwise emits a frozen `LogRecord` with `source: 'stdout'`, `message: text.trimEnd()`,
    and no `attributes`.
- `isStructuredLogLine(parsed: Record<string, unknown>): boolean` — pure predicate (module-
  local): returns `true` if `'msg' in parsed` (Pino) or (`'message' in parsed && 'level' in
  parsed`) (Winston). Prevents double-capture.
- `StdoutSource` is installed last in `createSdk` (after ConsoleSource, PinoSource,
  WinstonSource) — "catch-all" ordering matches `ARCHITECTURE.md` §9.

**Full integration test** (`tests/integration/full-log-capture.test.ts`):

Builds a real `Sdk` via `createSdk` with an `InMemoryExporter` (already exists), all four
sources installed (using the same conditional detection path as `createSdk`), a `FakeClock`,
and `TestDiagnostics`. Sequence:

1. Fire a Pino log via `sdk.getPinoDestination().write(pinoLine)`.
2. Fire a Winston log via `sdk.getWinstonTransport().log(winstonInfo, cb)`.
3. Fire a raw `process.stdout.write('hello from custom logger\n')`.
4. Call `sdk.deliver()` (flush the queue).
5. Assert three `LogRecord` events reach the exporter — one per source, correct `source`
   values, non-empty `attributes` for Pino and Winston, no duplicate from `StdoutSource`
   for the Pino/Winston writes.

**Contract suite extended:**

`describeLogSourceContract` runs against `StdoutSource`. Factory: construct with `FakeSink`,
`FakeClock`, `TestDiagnostics`; trigger = `process.stdout.write('test\n')`. The contract
suite now covers all four implementations — spec criterion #2 fully satisfied.

**Sample-app demo** (`sample-app/index.ts`):

- Add a Pino logger (`pino(sdk.getPinoDestination())`), a Winston logger (uses the default
  Winston logger after SDK `init()`), and a raw `process.stdout.write('raw log\n')` call.
- Running `npm run dev` + `npm run collector` shows three `LogRecord` events arriving at the
  collector with their respective `source` values.

**Unit tests** (`tests/capture/stdout-source.test.ts`):

- Plain text `'hello\n'` → `LogRecord` with `source: 'stdout'`, `message: 'hello'`.
- Pino-shaped JSON (`{ msg: 'x', time: ... }`) written to stdout → no `LogRecord` emitted
  (dedup guard fired) — spec criterion #5.
- Winston-shaped JSON (`{ message: 'x', level: 'info' }`) written to stdout → no `LogRecord`
  emitted.
- Malformed JSON (`'{bad'`) → captured as raw text `LogRecord`.
- After `dispose()`, `process.stdout.write` is restored to the original function — spec
  criterion #6.
- Force-throw inside the sink → `process.stdout.write` still delivers the original text;
  SDK does not throw into the caller.

## Acceptance criteria

- [ ] `StdoutSource.doInstall()` patches `process.stdout.write`; the original write always
  fires regardless of SDK errors — spec criterion #6.
- [ ] Plain `process.stdout.write('x\n')` produces a `LogRecord` with `source: 'stdout'` and
  `message: 'x'`; a Pino-shaped JSON write does **not** produce a duplicate event — spec
  criterion #5.
- [ ] After `dispose()`, `process.stdout.write` is the original function; subsequent writes
  do not reach the `Sink` — spec criterion #6.
- [ ] `describeLogSourceContract` passes for `StdoutSource` — spec criterion #2 (Stdout leg,
  completing the full contract suite across all four implementations).
- [ ] `full-log-capture.test.ts` asserts three distinct `LogRecord` events (Pino, Winston,
  raw stdout), correct `source` values, non-empty `attributes` on Pino/Winston records,
  and no double-capture from `StdoutSource` for structured-adapter lines — spec criterion #9.
- [ ] `StdoutSource` installed last in `createSdk`; all four sources disposed in Lifecycle
  teardown.
- [ ] Sample app updated: `npm run dev` + `npm run collector` shows Pino, Winston, and raw
  stdout `LogRecord`s at the collector — spec criterion #9 (demo).
- [ ] `npm run build` and `npm run typecheck` are clean — spec criterion #1.
- [ ] All Phase 1/2/3 and Issues 1–3 tests pass unchanged — spec criterion #10.
- [ ] Strongly typed (no `any`, no `as`), no comments, one thing per file.

## Blocked by

Issue 3 — `PinoSource` + `WinstonSource` + load-order guard + `createSdk` wiring.
