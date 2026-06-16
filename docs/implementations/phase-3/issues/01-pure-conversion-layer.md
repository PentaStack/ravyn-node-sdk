# Issue 1 — Pure conversion layer: `StackFrame`, `ErrorEvent`, `parseStack`, `toErrorEvent`

**Type:** AFK · **Slice of** `docs/implementations/phase-3/specs/phase-3-errors.md`

## What to build

The pure data foundation Phase 3 sits on: two value types and two pure conversion functions,
fully testable with no process state.

- `StackFrame` — frozen value type: `function?`, `file`, `line`, `column`.
- `ErrorEvent` — frozen value object (`kind: 'error'`, `name`, `message`, `stack: StackFrame[]`,
  `fatal`, `timestamp` from injected `Clock`, same minimal `EventContext` as `LogRecord`).
- `parseStack(stack: string): StackFrame[]` — pure function; converts a V8 `Error.stack` string
  to `StackFrame[]`. Named frames, anonymous frames, and `node:internal` frames must all parse;
  exotic lines degrade to a frame carrying only `file` (or are dropped), never throw. Implemented
  as a local regex, no global mutation (`Error.prepareStackTrace` is off-limits — it is a
  process-wide side effect).
- `toErrorEvent(thrown: unknown, fatal: boolean, clock: Clock, context: EventContext): ErrorEvent`
  — pure function; handles a thrown `Error` (uses `.name`, `.message`, `.stack`) and a thrown
  non-`Error` value (coerces to a synthetic message, empty stack). Returns a frozen `ErrorEvent`.

Unit tests cover `parseStack` (named frames, anonymous frames, `node:internal` frames, malformed
input) and `toErrorEvent` (thrown `Error`, thrown string, thrown plain object).

## Acceptance criteria

- [ ] `StackFrame` is a frozen value type with `function?`, `file`, `line`, `column` (spec model).
- [ ] `ErrorEvent` is a frozen value object matching the spec model; `timestamp` comes from the injected `Clock`.
- [ ] `parseStack` converts a representative V8 `Error.stack` (named, anonymous, `node:internal` frames) to `StackFrame[]` with correct `file`, `line`, `column`, and `function` where present — asserted by `parse-stack.test.ts` (spec criterion #2).
- [ ] `parseStack` never throws on malformed input; it degrades gracefully (spec criterion #2 / Boundaries).
- [ ] `toErrorEvent` produces a well-formed `ErrorEvent` for a thrown `Error` and for a thrown non-`Error` (string, plain object) — asserted by `to-error-event.test.ts` (spec criterion #3).
- [ ] No process state, no global side effects, no `Clock` calls inside `parseStack` (it is a pure string transform).
- [ ] `npm run build` and `npm run typecheck` are clean; all Phase 1/2 tests still pass (spec criteria #1, #8).
- [ ] Strongly typed (no `any`, no `as`), no comments, one thing per file, role-based names.

## Blocked by

None — can start immediately.
