# Spec: Phase 3 — Errors

> Status: **DRAFT — awaiting human approval.** This is the Specify phase only. No Plan,
> Tasks, or implementation until this spec is approved. Companion to
> [`../../../ARCHITECTURE.md`](../../../ARCHITECTURE.md) (the contract) and
> [`../../../ROADMAP.md`](../../../ROADMAP.md) Phase 3 (the scope). Builds directly on the
> Phase 2 reliable-delivery layer
> ([`../../phase-2/specs/phase-2-reliable-delivery.md`](../../phase-2/specs/phase-2-reliable-delivery.md)).

## Objective

Capture crashes — the highest-value signal — riding on the now-reliable `Dispatcher` so a
fatal error is **never lost**. A `throw` with no `try/catch` must arrive at the collector
**before** the process exits, with a **structured** stack trace (`file + line + function`)
the platform's static-analysis step can map to a symbol without reparsing strings.

Phase 2 made the pipe survive bad networks and shutdowns. Phase 3 adds the second signal —
errors — through that same pipe: a new `ErrorEvent` model, a stack parser, `GlobalErrorHooks`
for `uncaughtException` (fatal → emit → **flush** → `exit(1)`) and `unhandledRejection`
(non-fatal emit), and a manual `captureException()` on the facade.

**User:** the SDK author (us), validating that crashes are captured and flushed before
exit. **Success looks like:** the Phase 3 success criteria below all pass — an uncaught
exception reaches the collector with parsed frames, in strict emit-then-flush-then-exit
order, and the SDK still never throws into the host.

**In scope (ROADMAP Phase 3):**

- `ErrorEvent` model (`kind: 'error'`, `name`, `message`, `stack: StackFrame[]`, `fatal`),
  and the `StackFrame` value type.
- A pure `parseStack(stack)` helper: V8 `Error.stack` string → `StackFrame[]`.
- `GlobalErrorHooks` — registers `uncaughtException` (emit fatal → flush → `exit(1)`) and
  `unhandledRejection` (emit non-fatal). Injectable process-error registrar + exit, mirroring
  Phase 2's `ProcessSignals`, so it tests with no real handlers and no real exit.
- `captureException(error)` on the `index.ts` facade — the manual counterpart to the hooks
  (emit a non-fatal `ErrorEvent`). Guarded; no-op when uninitialized.
- Wiring of `GlobalErrorHooks` in `createSdk` (the composition root), alongside the existing
  `ConsoleSource` install and `Lifecycle`.

**Already shipped (consumed, not rebuilt):** the full delivery layer — `EventQueue`,
`Batcher`, `Compressor`, `RetryPolicy`, `CircuitBreaker`, `Dispatcher`; `flush()` /
`shutdown()` / `Lifecycle`; `guard()` / `guardAsync()`; injectable `Clock` + `Randomness`;
`Diagnostics`; `ProcessSignals` registrar pattern; `Sdk` (the `Sink`); pass-through
`Pipeline`; `ConsoleSource`; `Dsn`; `Envelope` / `LogRecord` / `TelemetryEvent` /
`EventContext` model; sample app + collector.

**Explicitly out of scope (deferred):** framework-level error capture (Express/Nest error
handlers) → **Phase 5** · Pino/Winston/Stdout sources + `BaseLogSource` → Phase 4 · request
context (`traceId`/`spanId` on `EventContext`) → Phase 5 · traces (6) · metrics (7) ·
`LogLevel` / `LevelFilter` / `RateSampler` / PII redaction / full `resolveConfig` precedence
/ TLS enforcement → Phase 8 · subpath exports & `Noop*` wiring → Phase 9.

## Tech Stack

- **Language:** TypeScript, `strict` mode. Zero-tolerance rules from
  [`../../../CLAUDE.md`](../../../CLAUDE.md) apply (no `any`/`as`, no comments, one thing per
  file, role-based names, SOLID, reuse via `Pick`/`Omit`/`Partial`).
- **Runtime:** Node 18+. Uses `process.on('uncaughtException' | 'unhandledRejection')` and
  `process.exit`, both reached only through an injectable port.
- **Build:** **tsup** — dual ESM + CJS + `.d.ts` (unchanged).
- **Test:** **Jest** (unchanged).
- **Runtime dependencies:** still **none**. The stack is parsed from the standard V8
  `Error.stack` string; no source-map or stack-trace library in Phase 3.

## Commands

```
Build:        npm run build          # tsup → dist/ (ESM + CJS + .d.ts)
Type-check:   npm run typecheck      # tsc --noEmit
Test:         npm test               # jest
Single test:  npx jest <path> -t "<test name>"
Dev app:      npm run dev            # tsx sample-app/index.ts
Collector:    npm run collector      # tsx sample-app/collector.ts (throwaway sink)
```

> Unchanged from Phase 1/2. `npm run typecheck` remains the standing static gate.

## Project Structure

Files follow `ARCHITECTURE.md` §6, §7, §9, scoped to what Phase 3 ships. Each file is one
thing. **New** files are marked; everything else is consumed unchanged.

```
src/
  index.ts                         # facade: + captureException(error)            (extended)
  sdk.ts                           # createSdk wires GlobalErrorHooks             (extended)
  model/
    telemetry-event.ts             # unchanged (Kind already includes 'error')
    log-record.ts                  # unchanged
    error-event.ts                 # ErrorEvent: name, message, stack[], fatal    (NEW)
    stack-frame.ts                 # StackFrame: function?, file, line, column     (NEW)
  capture/
    sink.ts                        # unchanged
    errors/
      global-error-hooks.ts        # uncaught → emit/flush/exit; unhandled → emit (NEW)
      parse-stack.ts               # pure: Error.stack string → StackFrame[]       (NEW)
      to-error-event.ts            # pure: unknown thrown value → ErrorEvent        (NEW)
  foundation/
    process-errors.ts              # port: add/remove uncaught & rejection handlers(NEW)
    node-process-errors.ts         # process.on/off-backed ProcessErrors           (NEW)
    process-exit.ts                # port: exit(code) (injectable, never real in test)(NEW)
    node-process-exit.ts           # process.exit-backed ProcessExit                (NEW)
  delivery/ ...                    # unchanged (Phase 2)
  processing/pipeline.ts           # unchanged (still pass-through)

sample-app/
  index.ts                         # + a deliberate uncaught throw to demo crash capture
  collector.ts                     # unchanged

tests/
  capture/
    parse-stack.test.ts            # V8 stack string → frames; multiline, anon, native (NEW)
    to-error-event.test.ts         # Error / non-Error thrown values → ErrorEvent  (NEW)
  integration/
    uncaught-exception.test.ts     # fatal: emit → flush → exit(1), strict order   (NEW)
    unhandled-rejection.test.ts    # non-fatal emit, no exit                        (NEW)
    capture-exception.test.ts      # manual captureException reaches the exporter   (NEW)
```

> `parse-stack` and `to-error-event` are **pure functions** (string/value in, value out) so
> they unit-test with no process state. `GlobalErrorHooks` takes the `ProcessErrors` and
> `ProcessExit` ports so its tests never register a real handler or kill the runner.

## Code Style

One real snippet beats prose. Pure conversion, strongly typed, no comments, role-based
names, collaborators injected (wired only in `createSdk`):

```ts
export class GlobalErrorHooks {
  private readonly onUncaught = (error: unknown): void => {
    guard(
      () => {
        this.sink.emit(this.toErrorEvent(error, true));
        void this.flushThenExit();
      },
      (fault) => this.diagnostics.record(fault)
    );
  };

  private async flushThenExit(): Promise<void> {
    await guardAsync(
      () => this.flush(),
      (fault) => this.diagnostics.record(fault)
    );
    this.exit.exit(1);
  }
}
```

Conversions (`parseStack`, `toErrorEvent`) are **pure functions of their input** — no
`Clock`, no globals beyond the value handed in — so they test directly. The `ErrorEvent`
mirrors `LogRecord`: a frozen value object built with `timestamp` from the injected `Clock`
and the same minimal `EventContext` (`service`, `environment`) the console source already
stamps. `unknown` over `any`; no casts; the hooks never echo the DSN.

## Testing Strategy

- **Framework:** Jest. Tests mirror `src/`.
- **Phase 3 deliverable (ROADMAP "Done when"):**
  - **Unit:** `parseStack` turns a representative V8 `Error.stack` (named frames, anonymous
    frames, `node:internal` frames) into `StackFrame[]` with `file`/`line`/`column`;
    `toErrorEvent` handles both a thrown `Error` and a thrown non-`Error` value.
  - **Integration:** a simulated `uncaughtException` produces a **fatal** `ErrorEvent`,
    then `flush` is awaited, then `exit(1)` is called — **in that order** (assert ordering,
    e.g. via a recorded call log on the fake ports); a simulated `unhandledRejection`
    produces a **non-fatal** `ErrorEvent` and does **not** exit; `captureException(err)`
    reaches the in-memory exporter.
- **Determinism:** no real handlers, no real exit, no real network. `GlobalErrorHooks` takes
  fake `ProcessErrors` (records registered handlers, lets the test fire them) and a fake
  `ProcessExit` (records the code instead of killing the runner) — exactly mirroring the
  Phase 2 fake `ProcessSignals` pattern.
- **Coverage:** 85% program-wide target (`ARCHITECTURE.md` §18).
- **Contract suites** (`LogSource`, `Exporter`, `Integration`) still begin when a port gets
  its second real implementation (Phase 4+), not now.

## Boundaries

**Always:**

- Follow `ARCHITECTURE.md` §7/§9; wire collaborators only in `createSdk`; inject via constructor.
- Strongly typed, no comments, one thing per file, role-based names.
- Wrap every host-reachable boundary (`captureException`, the `uncaughtException` and
  `unhandledRejection` handlers) in `guard()`/`guardAsync()` — the SDK never throws into the host.
- On a fatal error, **emit → await flush → exit** in that strict order; flush is bounded
  (reuse the Phase 2 shutdown/drain path) so a wedged exporter cannot hang the exit forever.
- Take `timestamp` from the injected `Clock`; reach `process.on`/`process.exit` only through
  the injectable ports.
- `ErrorEvent` is a frozen value object; `parseStack`/`toErrorEvent` return new objects.
- Run `npm run typecheck` and `npm test` before any commit.

**Ask first:**

- Adding any dependency (Phase 3 target is still **zero** runtime deps — no stack-trace or
  source-map library).
- Adding a `LogLevel` to the model now vs. deferring to Phase 8 (Open Question 1).
- Adding a config toggle to disable global error capture (Open Question 4).
- Changing the wire `Envelope`/`TelemetryEvent` shape beyond adding `ErrorEvent`.
- Whether `unhandledRejection` should also be fatal/exit in a future Node default-mode change.

**Never:**

- Call the real `process.exit` or register real `process.on` handlers in tests.
- Exit **before** flush completes (or before the bounded timeout) — that loses the crash report.
- Re-throw a captured error into the host, or let a parse failure on a malformed stack crash
  capture (degrade to an `ErrorEvent` with an empty `stack`, counted via `Diagnostics`).
- Log or echo the DSN / public key (not even in a captured error's attributes).
- Add Phase 4+ machinery (extra sources, framework error handlers, request context, PII) here.
- Reach for a global or `new` a collaborator outside `createSdk`.

## Success Criteria

1. `npm run build` and `npm run typecheck` are clean (zero type errors).
2. **Structured stack:** `parseStack` converts a real V8 `Error.stack` into `StackFrame[]`
   with `file`, `line`, `column`, and `function` where present — asserted by `parse-stack.test.ts`.
3. **Thrown-value tolerance:** `toErrorEvent` produces a well-formed `ErrorEvent` for both a
   thrown `Error` and a thrown non-`Error` (string/object) — asserted by `to-error-event.test.ts`.
4. **Uncaught → flush → exit (the headline demo):** a simulated `uncaughtException` emits a
   `fatal: true` `ErrorEvent`, the queue is flushed, **then** `exit(1)` is called, strictly
   in that order — asserted by `uncaught-exception.test.ts` on fake ports.
5. **Unhandled rejection:** a simulated `unhandledRejection` emits a `fatal: false`
   `ErrorEvent` and does **not** exit the process — asserted by `unhandled-rejection.test.ts`.
6. **Manual capture:** `captureException(new Error('x'))` after `init()` reaches the
   in-memory exporter as a non-fatal `ErrorEvent`; before `init()` it is a silent no-op.
7. **Fault isolation:** force the sink/flush/parse to throw inside each handler; the handler
   still returns, the process is not crashed by the SDK, and the internal-error counter
   increments (`Diagnostics`).
8. **No regressions:** all Phase 1/2 tests (delivery, lifecycle, fault-isolation,
   log-line, flush, shutdown) still pass unchanged.
9. **Demo:** the sample app's deliberate uncaught throw appears at the collector with parsed
   frames before the process exits.

## Open Questions

These need a human decision before/at approval — recommendations included.

1. **Does `ErrorEvent` carry a `level` now?** `ARCHITECTURE.md` §7 lists `level: LogLevel`
   on `ErrorEvent`, but `LogLevel`/`LevelFilter` are sequenced at Phase 8 and the current
   `LogRecord` has no `level` either. **Recommendation:** **defer `level`**. For Phase 3 the
   `fatal: boolean` already carries the only severity distinction errors need; introducing
   `LogLevel` now would be a Phase 8 feature pulled forward with no consumer. Add `level` to
   both `LogRecord` and `ErrorEvent` together when `LevelFilter` lands, and update §7's note
   then. (Flagging because it is a deliberate, documented deviation from the model diagram.)
2. **How is the stack parsed — regex or `Error.prepareStackTrace`?** V8's
   `Error.prepareStackTrace` gives structured `CallSite` objects with no string parsing, but
   it is a **global, process-wide mutation** — which fights principle 2 ("importing/running
   has no hidden global effects") and can collide with other tooling. **Recommendation:** a
   **pure regex `parseStack`** over the already-materialized `Error.stack` string. It is
   local, side-effect-free, trivially testable, and zero-dep. Accept that exotic frames may
   parse to a frame with only `file` (or land in a leftover raw form) — good enough for the
   platform's file+line mapping; revisit only if symbolication needs more.
3. **Is the fatal flush a fresh path or the existing shutdown drain?** The hooks need
   "deliver everything queued, bounded, then exit." Phase 2 already has
   `dispatcher.drainForShutdown()` behind a bounded timeout (the `Lifecycle` path).
   **Recommendation:** **reuse it** — `GlobalErrorHooks` calls the same bounded drain the
   `Lifecycle` uses (injected as a `() => Promise<void>`), so fatal-exit and `SIGTERM` share
   one drain semantics and one timeout. No new flush machinery.
4. **Should global error capture be config-toggleable?** `ARCHITECTURE.md`/`ROADMAP` don't
   list an option; some apps install their own `uncaughtException` handler and may not want
   ours, or may not want us to own the `exit`. **Recommendation:** **default-on, no new
   option in Phase 3** (YAGNI); add `errors: { captureUncaught, exitOnUncaught }` only if a
   real consumer needs to opt out. Note the interaction: we call `next`-style passthrough by
   **not** swallowing — other registered handlers still run, and we are additive listeners,
   not replacements.
5. **`captureException` — in Phase 3 or strictly Phase 5?** The ROADMAP Phase 3 "Ships" list
   names only `ErrorEvent` + `GlobalErrorHooks`; `ARCHITECTURE.md` §5 lists
   `captureException()` on the public facade. **Recommendation:** **include it now** — it is
   the trivial manual counterpart to the hooks (emit a non-fatal `ErrorEvent` through the
   same `toErrorEvent` + `Sink`), completes the errors signal's public surface, and costs
   almost nothing on top of work already being done. Flagging because it is a (small)
   addition beyond the literal Phase 3 bullet list.
