# Plan — Capture every `pino` logger (gap #2)

Closes gap #2 from `../local/capture-coverage-gaps.md`: capture pino output regardless of how the
logger was constructed, **zero user wiring**, keeping structured fields + correct `level`. Pairs
with `ARCHITECTURE.md` §4 / lines 419–420, which already mandate that `StdoutSource` is the
byte-level fallback patching **both** `process.stdout.write` **and** `fs.write`/`fs.writeSync` plus
worker-thread handling. Today's code only patches Path 1 — so this is the code catching up to the
canonical doc, not a new design.

## The load-bearing discovery

I checked the source instead of trusting the gaps doc's "stdout JSON is deliberately skipped"
framing. Two facts reshape the fix:

1. **sonic-boom (pino's default destination) writes via `fs.write` / `fs.writeSync` against
   `this.fd`** — `node_modules/sonic-boom/index.js:139,149,566,651,…`. This is Path 2 from the
   Confluence doc. It bypasses `process.stdout.write`.
2. **But pino only uses sonic-boom when stdout is _untampered_.** `pino/lib/tools.js:372`:
   ```js
   if (!hasBeenTampered(process.stdout)) {
     stream = buildSafeSonicBoom({ fd: process.stdout.fd || 1 })   // Path 2 (fs.write)
   } else {
     stream = process.stdout                                       // Path 1 (stream)
   }
   // hasBeenTampered(s) === s.write !== s.constructor.prototype.write
   ```
   Our `StdoutSource.doInstall()` reassigns `process.stdout.write` → `hasBeenTampered` is now
   `true` → **every pino logger built _after_ SDK init writes its NDJSON through our patched
   `process.stdout.write` (Path 1).**

So the dominant case — a plain `pino()` created after `init()` — *already reaches* `StdoutSource`.
The only reason it's lost is `onWrite` → `isStructuredLogLine` → **early return (drop)**. The
common-case fix is "stop dropping, start routing." Path 2 (fs.write) is the net for the residual
cases: loggers built **before** init (sonic-boom captured at construction) and any direct
`fs.writeSync(1, …)` caller.

## Scope

**In:**
- StdoutSource Path 1: route pino-shaped JSON lines into a structured `LogRecord` (`source: 'pino'`,
  mapped `level`) instead of dropping them.
- StdoutSource Path 2: patch `fs.write` + `fs.writeSync` for `fd === process.stdout.fd`, same
  routing, with a re-entry guard and the shared `WriteGuard`.
- Extract the pino line→`LogRecord` mapping so `PinoSource` and both stdout paths share one unit
  (reuse-over-redeclaration).

**Out (tracked elsewhere, not this plan):**
- **pino worker-thread `transport:` targets** — off-thread, pristine `fs`/`process.stdout`; escapes
  both main-thread patches. Documented ceiling + escape hatch below; the in-worker preload
  (Confluence Option C) is a follow-up because it needs a compiled `.cjs` shim shipped in the bundle.
- **Non-stdout destinations** (`pino(opts, pino.destination('/file'))`, custom fd) — not a stdout
  concern; the existing explicit `sdk.getPinoDestination()` / `pino.multistream` is the structured
  opt-in.
- **winston user loggers (#3)**, **logged-Error promotion (#4)**, **StderrSource (#5b)**,
  **LevelFilter (#5a)** — separate gaps.

## Decisions (defaults — override if wrong)

1. **Byte fallback, not factory-wrap.** `ARCHITECTURE.md` already chose the byte-level `StdoutSource`
   over require-time factory wrapping. Factory-wrap (`pino.multistream([userDest, sdkDest])` at
   require time) is CJS-only, must re-implement pino's arg-overload parsing, and must special-case
   the worker `transport:` option — more surface for equal stdout fidelity (a multistream
   destination still receives the serialized NDJSON line, same as we parse). The byte patch also
   works under ESM (runtime patch, not `require.cache`). Keep `getPinoDestination()` as the
   structured opt-in for non-stdout sinks.
2. **Route only pino-shaped lines; keep dropping winston-shaped.** The current `isStructuredLogLine`
   drop does double duty — it also stops `StdoutSource` from re-capturing the winston **default**
   logger (already captured by `WinstonSource` via `winston.add`). Distinguish by line shape:
   - pino → numeric `level` **and** `msg` present → **route** (structured pino record).
   - winston → string `level` + `message` → **keep dropping** (owned by `WinstonSource`; we can't
     tell default from a user `createLogger()` by shape, so dropping is the double-count-safe choice
     — user winston stays gap #3).
   - other JSON / plain text → text record, `level: 'info'` (unchanged).
3. **`source: 'pino'`, mapped level.** Routed lines are attributed to pino and carry the real level
   via the existing `levelFromPinoNumber`, not `stdout`/`info`. Same `clock`/`service`/`environment`
   as `StdoutSource`.
4. **Two guards, distinct jobs.**
   - `WriteGuard` (existing, shared with `ConsoleSource`): suppress capture on **both** paths while
     console is forwarding, so `console.*` isn't double-counted.
   - A private re-entry boolean (Confluence §6): when piped (non-TTY) stdout, `process.stdout.write`
     may flush internally via `fs.write` — set the flag around Path 1 handling, check it at the top
     of the Path 2 patch, so one logical line isn't captured twice or double-wrapped.
5. **Capture `process.stdout.fd` once at install.** If `undefined` (some worker contexts), skip the
   Path 2 patch — can't identify fd 1 — and rely on Path 1.

## Double-capture matrix (the thing that must stay correct)

| Producer | Reaches | Captured by | Double? |
| --- | --- | --- | --- |
| `pino()` built **after** init | `process.stdout.write` (tampered → Path 1) | StdoutSource routes → pino record | no — sonic-boom unused |
| `pino()` built **before** init | sonic-boom `fs.write(1)` (Path 2) | StdoutSource fs patch routes → pino record | no — bypasses Path 1 |
| `console.log` | `process.stdout.write` + maybe internal `fs.write` | ConsoleSource; both stdout paths suppressed by `WriteGuard` | no |
| Path 1 line, piped stdout flushing via `fs.write` | Path 1 then internal Path 2 | re-entry flag skips Path 2 | no |
| winston **default** `winston.info()` | `WinstonSource` + its Console transport → stdout | WinstonSource; stdout drops winston-shaped | no |
| `pino({}, sdk.getPinoDestination())` (explicit) | PinoSource only (not stdout) | PinoSource | no |
| `pino.multistream([stdout, sdkDest])` | stdout **and** sdkDest | both | **yes — documented edge**, rare; revisit only if reported |

## Worker-thread ceiling — don't pretend coverage

`pino({ transport: { target: 'pino-pretty' } })` runs the destination in a `worker_thread` with its
own `fs` / `process.stdout`; neither main-thread patch sees it (Confluence §4). Escape hatches, in
order of laziness:
- **A.** Pass the formatter as a main-thread stream destination instead of `transport:` →
  `pino({}, pretty())` → flows through Path 1. (Confluence Option A.)
- **A′.** `pino({}, sdk.getPinoDestination())` — explicit, already supported.
- **C (follow-up).** Preload the patch in the worker via `transport.worker.execArgv =
  ['--require', '<patch>.cjs']`. Needs a compiled `.cjs` shim in the package — defer.

Document A/A′ now; file C as a tracked follow-up. Also note: pino-pretty / non-JSON output is
captured as **text** (`source: 'stdout'`, `level: 'info'`) — no structured fields — which is the
right trade-off for a fallback.

## New files (one thing each)

| File | Contents |
| --- | --- |
| `src/capture/sources/pino-log-record.ts` | `toPinoLogRecord(entry, clock, context): LogRecord` — the line→record mapping lifted verbatim from `PinoSource.toLogRecord`, now shared |
| `src/foundation/parse-json-object.ts` | `parseJsonObject(text): Record<string, unknown> \| null` — the `isRecord` + `tryParseJson` pair currently duplicated in `pino-source.ts` and `stdout-source.ts` |

## Changed files

| File | Change |
| --- | --- |
| `src/capture/sources/pino-source.ts` | delegate to `toPinoLogRecord` + `parseJsonObject` (drop the local copies); behaviour unchanged |
| `src/capture/sources/stdout-source.ts` | (1) Path-1 routing: pino-shaped → `toPinoLogRecord` (`source: 'pino'`), winston-shaped → drop, else → text; (2) Path-2: patch/restore `fs.write` + `fs.writeSync` for fd 1 with `WriteGuard` + re-entry guard; (3) capture `stdoutFd` at install |
| `docs/ARCHITECTURE.md` | small addendum under the StdoutSource note: the `hasBeenTampered` interaction (post-init pino → Path 1), the pino-vs-winston routing rule, and the worker-transport ceiling. Doc is canonical — update with the code |
| `docs/local/capture-coverage-gaps.md` | flip gap #2 / matrix rows per the "update the gaps doc" step below |

## Design sketch — `stdout-source.ts`

```ts
// install: capture originals once
this.stdoutFd = process.stdout.fd;                 // may be undefined → skip Path 2
this.originalFsWrite = fs.write;
this.originalFsWriteSync = fs.writeSync;
// …patch process.stdout.write (Path 1, existing) and fs.write/fs.writeSync (Path 2)

private onWrite(text: string): void {               // shared by both paths
  const parsed = parseJsonObject(text.trim());
  if (parsed !== null) {
    if (isPinoShaped(parsed)) {                      // numeric level && 'msg' in parsed
      this.sink.emit(toPinoLogRecord(parsed, this.clock, this.context));
      return;
    }
    if (isWinstonShaped(parsed)) return;             // owned by WinstonSource — drop
  }
  this.sink.emit(this.toLogRecord(text));            // text, level: 'info'
}
```

Path 2 patch body (Confluence §3.4 / §6, minimal — fd-guard first, pass everything else through):

```ts
const patched = (...args: unknown[]) => {
  const fd = args[0];
  if (this.reentrant || fd !== this.stdoutFd || this.writeGuard?.active) {
    return original.apply(fs, args);                 // not ours / suppressed / re-entry
  }
  this.reentrant = true;
  try {
    guard(() => this.onWrite(decodePayload(args[1], args[2], args[3])),
          (e) => this.diagnostics.record(e));
  } finally {
    this.reentrant = false;
  }
  return original.apply(fs, args);                   // forward original bytes unchanged
};
```

We **observe** on Path 2, we don't rewrite the bytes (unlike the Confluence demo's envelope) — the
SDK ships the event through the pipeline; the terminal still gets the original line.

## Tests

- **`tests/capture/stdout-source.test.ts`** — invert line 28: pino-shaped JSON (`{"level":30,
  "msg":"hi",…}`) now **emits** a record with `source: 'pino'`, `level: 'info'`, `message: 'hi'`.
  Keep line 36: winston-shaped (`message`+string `level`) still **skipped**. Add: `fs.write` /
  `fs.writeSync` on fd 1 with a pino line → captured; on another fd → passed through, not captured;
  re-entry flag prevents double when Path 1 internally flushes via Path 2; `WriteGuard.active`
  suppresses both paths; `dispose()` restores `process.stdout.write`, `fs.write`, `fs.writeSync`.
- **`tests/capture/pino-source.test.ts`** — unchanged assertions; proves the extracted
  `toPinoLogRecord` kept behaviour.
- **New `tests/capture/pino-log-record.test.ts`** — the mapper in isolation (level mapping, `msg`
  fallback, `attributes` from `rest`, dropped `time`/`pid`/`hostname`).
- **`tests/integration/full-log-capture.test.ts`** — add a plain `pino()` (no destination) and
  assert its line is captured via the stdout path with `source: 'pino'` + correct level, alongside
  the existing explicit-destination case.
- **`tests/capture/log-source-contract.test.ts`** — still green.
- Determinism: injected `Clock` + fake fd; no real timers/network. Coverage ≥ 85%.

## Order of work

1. `foundation/parse-json-object.ts`, `capture/sources/pino-log-record.ts` (extractions).
2. Rewire `pino-source.ts` onto both; `npm run typecheck` + existing pino tests green (pure refactor
   gate).
3. `stdout-source.ts`: Path-1 routing, then Path-2 fs patch + guards + dispose.
4. Tests (new + inverted); `npm test`; confirm coverage ≥ 85%.
5. Sync `docs/ARCHITECTURE.md` addendum.
6. Update `docs/local/capture-coverage-gaps.md` (below).

## Done when

A plain `pino()` (no SDK wiring) created after `init()` is captured as a structured pino `LogRecord`
with the right `level`; a pino logger built **before** init is captured via the `fs.write` net;
`console.*` and winston-default are **not** double-counted; `fs.write`/`fs.writeSync` to other fds
are untouched; `dispose()` fully restores all three originals; `npm run typecheck` and `npm test`
green, coverage ≥ 85%. Implementation ends with a **Review Order** per `CLAUDE.md`.

## Final step — update the gaps document

After the code lands, edit `docs/local/capture-coverage-gaps.md`:
- Matrix: flip the **"pino, any user-defined logger"** row to ✅ for the stdout/fd path (structured,
  with level), noting the worker-`transport:` and non-stdout-destination ceilings. Update the
  "raw `process.stdout.write`" reasoning to mention pino-shaped routing.
- §2: mark the construction-path gap resolved for stdout-targeting loggers; restate the two open
  ceilings (worker transport → follow-up C; non-stdout → explicit destination).
- Remediation #2: replace "require-time factory wrap" with the shipped approach (byte fallback,
  both paths, `hasBeenTampered` rationale); keep the worker preload as the named follow-up.
- Note `ARCHITECTURE.md` was synced.
</content>
</invoke>
