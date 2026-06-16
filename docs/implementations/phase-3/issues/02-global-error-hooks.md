# Issue 2 — `GlobalErrorHooks`: injectable ports + uncaught/unhandled handlers

**Type:** AFK · **Slice of** `docs/implementations/phase-3/specs/phase-3-errors.md`

## What to build

The headline Phase 3 feature: capture fatal crashes and unhandled rejections through injectable
ports so the SDK never touches the real process in tests.

**Ports (two new, mirroring the Phase 2 `ProcessSignals` pattern):**

- `ProcessErrors` — port for `process.on`/`process.off` on `'uncaughtException'` and
  `'unhandledRejection'`. `NodeProcessErrors` is the production implementation.
- `ProcessExit` — port for `process.exit(code)`. `NodeProcessExit` is the production
  implementation.

**`GlobalErrorHooks`:**

- Registers on `uncaughtException`: calls `toErrorEvent(error, true, ...)`, emits the fatal
  `ErrorEvent` into the `Sink`, then `await`s the bounded flush (reuses the `Dispatcher`'s
  existing drain path — no new flush machinery), then calls `exit(1)`. Strict order:
  emit → flush → exit.
- Registers on `unhandledRejection`: calls `toErrorEvent(reason, false, ...)`, emits the
  non-fatal `ErrorEvent`. Does **not** exit.
- Every handler is wrapped in `guard()`/`guardAsync()` — the SDK never throws into the host.
  A parse failure, a sink fault, or a flush fault is swallowed and counted via `Diagnostics`;
  the handler still returns.
- `install()` / `uninstall()` methods delegate to the injected `ProcessErrors` port (mirroring
  Phase 2 `ProcessSignals.install()`).

**Integration tests (fake ports, no real handlers, no real exit):**

- `uncaught-exception.test.ts`: fire the registered handler with a fake error; assert a `fatal: true`
  `ErrorEvent` was emitted, then flush was awaited, then `exit(1)` was called — **in that strict
  order** via a recorded call log on the fakes (spec criterion #4).
- `unhandled-rejection.test.ts`: fire the registered handler; assert a `fatal: false` `ErrorEvent`
  was emitted and `exit` was **not** called (spec criterion #5).
- Fault-isolation: force sink, flush, and `parseStack` to throw inside each handler; assert the
  handler returns normally, the process is not crashed, and the internal-error counter increments
  (spec criterion #7).

## Acceptance criteria

- [ ] `ProcessErrors` port (add/remove handlers for `uncaughtException`/`unhandledRejection`) and `NodeProcessErrors` implementation exist.
- [ ] `ProcessExit` port (`exit(code: number): void`) and `NodeProcessExit` implementation exist.
- [ ] `GlobalErrorHooks` registers both handlers via the injected `ProcessErrors` port; all collaborators injected via constructor, wired nowhere yet (Issue 3).
- [ ] `uncaughtException` path: emit fatal `ErrorEvent` → await bounded flush → `exit(1)`, verified in strict order by `uncaught-exception.test.ts` (spec criterion #4).
- [ ] `unhandledRejection` path: emit non-fatal `ErrorEvent`, no exit, verified by `unhandled-rejection.test.ts` (spec criterion #5).
- [ ] Both handlers wrapped in `guard()`/`guardAsync()`; forced faults inside each leave the handler returning normally and the internal-error counter incremented (spec criterion #7).
- [ ] No real `process.on`/`process.exit` called in any test.
- [ ] `npm run build` and `npm run typecheck` are clean; all Phase 1/2 and Issue 1 tests still pass (spec criteria #1, #8).
- [ ] Strongly typed (no `any`, no `as`), no comments, one thing per file, role-based names.

## Blocked by

- Issue 1 — Pure conversion layer (`ErrorEvent` model, `toErrorEvent`).
