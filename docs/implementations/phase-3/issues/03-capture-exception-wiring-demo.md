# Issue 3 — `captureException` + `createSdk` wiring + sample-app demo

**Type:** AFK · **Slice of** `docs/implementations/phase-3/specs/phase-3-errors.md`

## What to build

Complete the Phase 3 public surface, wire everything into the composition root, and prove the
full path with a live demo.

**`captureException(error: unknown): void` on the `index.ts` facade:**

The manual counterpart to `GlobalErrorHooks`. Calls `toErrorEvent(error, false, ...)` and emits
the resulting non-fatal `ErrorEvent` into the `Sink`. Wrapped in `guard()` — the SDK never
throws into the host. Guarded no-op (silent) when called before `init()`.

**`createSdk` wiring:**

Wire `GlobalErrorHooks` in the composition root alongside the existing `ConsoleSource` install
and `Lifecycle`. Inject `NodeProcessErrors`, `NodeProcessExit`, and the bounded flush delegate
(the existing `Dispatcher` drain path). Call `hooks.install()` as part of SDK startup. No
collaborators constructed outside `createSdk`.

**Integration test (`capture-exception.test.ts`):**

- `captureException(new Error('x'))` after `init()` reaches the in-memory exporter as a
  `fatal: false` `ErrorEvent` (spec criterion #6).
- `captureException(err)` before `init()` is a silent no-op — no throw, no crash.

**Sample-app demo:**

Add a deliberate uncaught `throw` to `sample-app/index.ts` (after the existing log lines).
Running `npm run dev` while the collector is up should show the `ErrorEvent` with parsed frames
arriving at the collector before the process exits (spec criterion #9).

## Acceptance criteria

- [ ] `captureException(error)` is exported from `index.ts`; emits a non-fatal `ErrorEvent` through `toErrorEvent` + `Sink` when the SDK is initialized (spec criterion #6).
- [ ] `captureException` before `init()` is a silent no-op — no throw, no crash (spec criterion #6).
- [ ] `captureException` is wrapped in `guard()`.
- [ ] `GlobalErrorHooks` is wired in `createSdk` with `NodeProcessErrors`, `NodeProcessExit`, and the existing bounded drain as the flush delegate; `install()` is called at SDK startup.
- [ ] `capture-exception.test.ts` asserts the above two behaviors against an in-memory exporter.
- [ ] `sample-app/index.ts` has a deliberate uncaught throw; running the sample app against the collector shows a parsed-frame `ErrorEvent` arriving before process exit (spec criterion #9).
- [ ] `npm run build` and `npm run typecheck` are clean; all Phase 1/2 and Issues 1–2 tests still pass (spec criteria #1, #8).
- [ ] Strongly typed (no `any`, no `as`), no comments, one thing per file, role-based names.

## Blocked by

- Issue 2 — `GlobalErrorHooks` (ports, hooks, integration tests).
