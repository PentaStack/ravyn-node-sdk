# Issue 1 — Model foundation: `Attributes` type, `LogRecord` extension, `FakeSink`

**Type:** AFK · **Slice of** `docs/implementations/phase-4/specs/phase-4-full-log-capture.md`

## What to build

The pure data foundation Phase 4 sits on: a named `Attributes` type, one optional field
added to `LogRecord`, and a `FakeSink` test helper that the contract suite and unit tests
will use in every subsequent issue.

- `Attributes` — a named type alias `Record<string, unknown>` in `src/types/attributes.ts`.
  Named once; never written inline again.
- `LogRecord` extended — add `attributes?: Attributes` to carry structured fields (Pino
  extra keys, Winston metadata). `source: string` is intentionally deferred to Issue 2 where
  `ConsoleSource` is updated to set it; adding a required field here before the source
  produces it would break the build.
- `FakeSink` — a test helper in `tests/support/fake-sink.ts` that implements `Sink` and
  records every emitted `TelemetryEvent` in an array. No logic beyond recording. Used by the
  contract suite (Issue 2) and every source unit test (Issues 2–4).

No process state. No library imports. Both changes are pure data/type-level; no behavior
changes, no new runtime code paths.

## Acceptance criteria

- [ ] `src/types/attributes.ts` exports `Attributes = Record<string, unknown>`; the type is
  used in `LogRecord` — not inlined.
- [ ] `LogRecord` has `attributes?: Attributes`; existing fields (`kind`, `timestamp`,
  `context`, `message`) are unchanged.
- [ ] All existing tests that construct a `LogRecord` inline still compile and pass unchanged
  (the field is optional — no breakage).
- [ ] `tests/support/fake-sink.ts` exports `FakeSink` implementing `Sink`; its `events`
  array accumulates every `emit()` call; a `reset()` method clears it.
- [ ] `npm run build` and `npm run typecheck` are clean.
- [ ] All Phase 1/2/3 tests pass unchanged (spec criterion #10).
- [ ] Strongly typed (no `any`, no `as`), no comments, one thing per file.

## Blocked by

None — can start immediately.
