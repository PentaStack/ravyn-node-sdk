# Issue 2 — `BaseLogSource` + `ConsoleSource` refactor + `LogSource` contract suite

**Type:** AFK · **Slice of** `docs/implementations/phase-4/specs/phase-4-full-log-capture.md`

## What to build

The structural foundation all four sources share: a `BaseLogSource` Template Method base that
owns install/dispose bookkeeping once, and the first run of the `LogSource` contract suite
against the refactored `ConsoleSource`.

**`BaseLogSource`** (`src/capture/base-log-source.ts`):

- Abstract class implementing `LogSource`. Takes `Sink`, `Clock`, `service`, `environment`,
  `Diagnostics` as constructor parameters — available to all subclasses as `protected readonly`.
- Tracks `private installed = false`.
- `install()`: if already installed, emits a `Diagnostics` warning and returns; otherwise
  calls `doInstall()` then sets `installed = true`.
- `dispose()`: if not installed, returns; otherwise calls `doDispose()` then sets
  `installed = false`. Calling `install()` again after `dispose()` re-enables capture.
- `abstract doInstall(): void` and `abstract doDispose(): void` for subclasses.

**`LogRecord.source`** — add `source: string` as a required field now that `ConsoleSource`
is being updated. Every `LogRecord` must carry the name of the source that produced it.

**`ConsoleSource` refactored** (`src/capture/sources/console-source.ts`):

- Extends `BaseLogSource`; removes its own `private installed` flag and the `if (this.original)`
  guard (now in the base).
- `doInstall()`: patches `console.log`.
- `doDispose()`: restores `console.log`.
- `toLogRecord()` includes `source: this.name` (i.e., `'console'`) and `attributes: undefined`
  (ConsoleSource produces only a message string, no structured fields).

**`LogSource` contract suite** (`tests/capture/log-source-contract.test.ts`):

A `describeLogSourceContract(name, factory)` helper that takes a source factory function and
asserts the port's behavioral guarantees. Runs against `ConsoleSource` in this issue;
subsequent issues call the same helper for Pino, Winston, and Stdout sources.

Contract assertions (shared, same for every implementation):
- After `install()`, a relevant trigger (log call / write / etc.) reaches the `FakeSink`.
- Calling `install()` twice emits one diagnostic warning and does not double-register (the
  trigger produces exactly one event, not two).
- After `dispose()`, the trigger no longer reaches the `FakeSink`.
- After `dispose()` + `install()` again, the trigger reaches the `FakeSink` again.

The `ConsoleSource` factory for the contract suite: construct with a `FakeSink`, `FakeClock`,
and `TestDiagnostics`; trigger = call `console.log('x')`.

## Acceptance criteria

- [ ] `src/capture/base-log-source.ts` exports `BaseLogSource`; the double-install path emits
  a `Diagnostics` warning and returns without calling `doInstall()` again.
- [ ] `LogRecord` now has `source: string` (required); all existing places that construct a
  `LogRecord` (currently `ConsoleSource`) compile with `source` set — spec criterion #8.
- [ ] `ConsoleSource` extends `BaseLogSource`; its own `private original`/`installed` logic
  is gone; behavior is identical (captured line reaches `Sink`, original `console.log` still
  fires) — spec criterion #10 (no regressions).
- [ ] `describeLogSourceContract` helper exists and its four behavioral assertions all pass
  for `ConsoleSource` — spec criterion #2 (partial: ConsoleSource leg).
- [ ] `FakeSink` (from Issue 1) is used throughout the contract suite and source unit tests;
  no in-test mock recreations of Sink.
- [ ] `npm run build` and `npm run typecheck` are clean.
- [ ] All Phase 1/2/3 integration tests pass unchanged (existing `ConsoleSource` behavior is
  preserved).
- [ ] Strongly typed (no `any`, no `as`), no comments, one thing per file.

## Blocked by

Issue 1 — Model foundation (`Attributes`, `LogRecord.attributes?`, `FakeSink`).
