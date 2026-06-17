# Issue 4 Review — `StdoutSource` + full integration test + sample-app demo

> Final issue of Phase 4. Review-only pass: no files modified. Build, typecheck, and the full
> Jest suite were run as evidence. Two skills applied: `ponytail` (YAGNI ladder) and
> `lazy-senior-critic` (correctness lens).

## Evidence gathered

- `npm run typecheck` — **clean** (zero errors).
- `npm run build` — **clean** (tsup ESM + CJS + `.d.ts` all succeed).
- `npx jest` — **37 suites / 150 tests, all pass.** (One non-fatal "worker process failed to
  exit gracefully" warning and stray `raw log` / `hello` lines leaked to the real stdout during
  the run — test hygiene, not correctness; see nitpicks.)

## What `WriteGuard` actually is (context the spec does not give)

`WriteGuard` is a single shared mutable boolean (`{ active: boolean }`) created once in
`createSdk` and injected into **both** `ConsoleSource` and `StdoutSource`. It solves a
double-capture problem the spec never names: `console.log` writes plain text through
`process.stdout.write`, which `StdoutSource` now patches. Without coordination, every
`console.log` would be captured **twice** — once by `ConsoleSource`, once by `StdoutSource`
(plain text is not structured JSON, so `isStructuredLogLine` does not skip it).

`ConsoleSource.doInstall` sets `writeGuard.active = true` immediately before invoking the
original `console.log`, and resets it in a `finally`. While `active` is true, the patched
`process.stdout.write` skips its intercept. The wired path was traced and is sound:

```
console.log('x')
  → ConsoleSource emits LogRecord (its own capture)
  → writeGuard.active = true
  → native console.log → process.stdout.write (patched)
      → active === true → StdoutSource skips intercept
      → forwards bytes to real stdout
  → finally: writeGuard.active = false
```

Open Question 2 in the spec only contemplated the **pino-on-stdout** double-capture case (solved
by `isStructuredLogLine`). The **console-on-stdout** case — and `WriteGuard` as its solution —
is new architecture introduced in this issue with no mention in the spec or `ARCHITECTURE.md`.

---

## Findings by severity

### Blockers

**None.** No correctness defect. Build/typecheck/tests are green, and the suppression mechanism
was traced end-to-end and holds, including the `try/finally` fault path (verified below).

### Warnings

**W1 — The `WriteGuard` suppression is entirely untested.** The single reason `WriteGuard`
exists is to make `console.log` produce exactly one event when `StdoutSource` is also live, yet
no test asserts that:
- `full-log-capture.test.ts` never calls `console.log` — it fires Pino via `dest.write(...)`,
  Winston via `transport.log(...)`, and one raw `process.stdout.write`. Three disjoint paths.
- `flaky-delivery.test.ts` calls `console.log` but only asserts `receivedCount > 0`, so a
  double-capture would still pass.
- The `ConsoleSource` contract leg (`makeConsoleSourceUnderTest`) constructs the source with **no
  `writeGuard` and no live `StdoutSource`**, so it never exercises suppression.

  A regression that breaks `WriteGuard` (e.g. dropping the `active=true` line) ships green. The
  missing test is specific: *with both `ConsoleSource` and `StdoutSource` installed against one
  `Sink`, `console.log('x')` yields exactly one `LogRecord`.* This is the top fix-before-merge gap.

**W2 — `WriteGuard` is undocumented architectural drift.** A shared mutable boolean coordinating
two sources via temporal coupling is real new architecture. CLAUDE.md and `ARCHITECTURE.md` §9
require doc-sync-first ("if code and that doc disagree, one of them is a bug"). `ARCHITECTURE.md`
§9 lists the four sources and the structured-first / fallback-last ordering but says nothing about
inter-source write coordination. The spec's Open Question 2 should be extended (or §9 amended) to
record the console→stdout dedup decision before this lands.

**W3 — `isStructuredLogLine` can silently *drop* logs, not only dedup them.** If `pino` is present
in `require.cache` (so `PinoSource` is wired and `getPinoDestination()` exists) but the user
constructs a plain `pino()` that writes JSON straight to stdout — never routing through
`getPinoDestination()` — then `StdoutSource` sees pino-shaped JSON, `isStructuredLogLine` returns
true, and the line is **skipped**, while `PinoSource` received no input. The log vanishes
entirely. This is a direct consequence of the *approved* Open Question 2 heuristic (false-positive
skip), so it is a **known-limitation doc note, not rework** — but it should be written down, not
discovered in production. The same logic also means any home-rolled JSON logger that happens to
emit `{ msg }` or `{ message, level }` is dropped by `StdoutSource` with no structured adapter to
catch it.

### Nitpicks

**N1 — `StdoutSource` stores two references where one suffices.** `this.original` (unbound, used
for the identity-preserving restore in `doDispose`) **and** `this.forwardWrite` (`original.bind`).
The bound copy is pure convenience: forward via `this.original.call(process.stdout, chunk, ...)`
and drop `forwardWrite`. One fewer field, identical behavior. (Ponytail rung 5.) Note both fields
use definite-assignment `!` — consistent with `ConsoleSource`, acceptable, not a cast.

**N2 — `WriteGuard` interface file is mild ceremony.** A dedicated exported one-field interface +
a sixth constructor param threaded through two sources, all to carry a single boolean. The
mechanism is needed; the standalone interface file is the ceremony. Consistent with the
codebase's "everything is typed" posture, so not worth changing — flagged only for completeness.

**N3 — Test hygiene.** Patched `process.stdout.write` forwards to the real stdout during unit
tests, leaking `raw log` / `hello` / JSON lines into the Jest output, and the run ends with a
"worker process failed to exit gracefully" warning. Neither affects correctness; both are noise
that a future cleanup (mock the forward target, ensure timers `.unref()`) would remove.

---

## Review-dimension answers (the specific questions asked)

- **`WriteGuard` coupling — right abstraction or SRP violation?** It is genuine temporal coupling:
  two sources share one mutable flag whose correctness depends on `console.log`→`stdout.write`
  being synchronous and non-reentrant (true for Node's TTY/pipe console today). Defensible and
  minimal for the real problem, but it is coordination logic that belongs documented (W2) and
  tested (W1). Not an SRP violation per se — `createSdk` owns the wiring, each source only reads
  or writes its injected flag — but it is the kind of shared-state seam that needs a test to stay
  honest.

- **`StdoutSource` dual-field — necessary?** No. One field (`original`) is enough; see N1.

- **`process.stdout.write` wrapper overloads under `strict`.** The branch form handles all four
  call shapes without `any`/`as`:
  - `write(chunk)` → `encodingOrCallback` undefined → `forwardWrite(chunk, undefined, undefined)` ✓
  - `write(chunk, encoding)` → string second arg → `forwardWrite(chunk, encoding, undefined)` ✓
  - `write(chunk, callback)` → function second arg → branch calls `forwardWrite(chunk, cb)` ✓
  - `write(chunk, encoding, callback)` → `forwardWrite(chunk, encoding, callback)` ✓
  `npm run typecheck` confirms it compiles clean under `strict: true`.

- **`isStructuredLogLine` coverage.** Correctly skips Pino (`'msg' in parsed`) and Winston
  (`'message' in parsed && 'level' in parsed`). Edge case: a home-rolled logger emitting
  `{ message, level }` (or `{ msg }`) **is** incorrectly skipped — confirmed by the predicate and
  flagged as W3. This is the accepted Open Question 2 false-positive trade-off.

- **`try/finally` resetting `active=false` — any problem?** No. On the synchronous Node console
  path, the `stdout.write` happens inside the `try` while `active` is true; `finally` resets only
  after the original returns. Resetting *before* the original returned would be wrong, but the code
  does not do that. The only theoretical hazard (W "regret later") is async-buffered or reentrant
  console output flushing after the reset — not reachable on today's synchronous console, but
  unguarded and untested.

- **Fault isolation — `original` throws, `finally` still resets `active`.** Correct, and important.
  If the reset lived after the call instead of in `finally`, a throwing original write would leave
  `active` stuck true, permanently suppressing **all** future `StdoutSource` captures. The `finally`
  guarantees the flag returns to `false` regardless, so one bad write can't disable the catch-all.
  Matches §17 (the SDK degrades, never wedges).

- **`full-log-capture.test.ts` — does it verify NO double-capture, or just count == 3?** It proves
  **count/shape == 3 via three disjoint injection paths.** It does **not** verify dedup: the Pino
  and Winston bytes are pushed directly into the source objects (`dest.write`, `transport.log`) and
  never traverse `process.stdout`, so `StdoutSource.onWrite` / `isStructuredLogLine` are never
  invoked in that test — it would pass even if `isStructuredLogLine` always returned `false`. Dedup
  is exercised **only** at the unit level in `stdout-source.test.ts` (the Pino-shaped and
  Winston-shaped skip cases). And console→stdout dedup is exercised nowhere (W1).

- **No `any`/`as` in `stdout-source.ts`.** Confirmed clean — no `any`, no `as`. Two `!`
  definite-assignment assertions only (`original`, `forwardWrite`), which are not casts.

---

## Phase 4 overall verdict: **SHIP WITH FIXES**

The code is correct, fully typed, builds and typechecks clean, and all 150 tests pass. The
suppression mechanism was traced and is sound, including its fault path. What blocks a clean merge
is **quality/process**, not correctness: the central new mechanism (`WriteGuard`) is **untested**
(W1) and **undocumented** (W2), and an approved heuristic's log-dropping edge needs a written note
(W3). These are fix-before-merge gaps, not a rework. Recommended before closing Phase 4:

1. Add one integration assertion: both sources live → `console.log('x')` → exactly one `LogRecord`.
2. Sync the docs: record the console→stdout dedup decision in spec Open Question 2 and/or
   `ARCHITECTURE.md` §9, plus the W3 log-drop limitation.
3. (Optional) Collapse `StdoutSource`'s two write refs into one (N1).

### Spec success-criteria coverage (#1–#10)

| # | Criterion | Status | Proven by |
|---|-----------|--------|-----------|
| 1 | `build` + `typecheck` clean | ✅ | Run live this review — both clean |
| 2 | All four sources pass `describeLogSourceContract` | ✅ | `log-source-contract.test.ts` — Console/Pino/Winston/Stdout legs all pass |
| 3 | Pino capture (`source: 'pino'`, message, attributes) | ✅ | `pino-source.test.ts` + Issue 3 |
| 4 | Winston capture (mapping, internals stripped, `cb()` always) | ✅ | `winston-source.test.ts` + Issue 3 |
| 5 | Stdout plain-text capture; Pino-shaped JSON not duplicated | ✅ | `stdout-source.test.ts` (plain-text + Pino-shaped/Winston-shaped skip) |
| 6 | Original write preserved; dispose restores original fn | ✅ | `stdout-source.test.ts` (restore + throwing-sink-still-writes cases) |
| 7 | Load-order warning (pino/winston in cache; none / undefined safe) | ✅ | `load-order-guard.test.ts` (Issue 3) |
| 8 | Every source emits frozen `LogRecord` with extended shape | ✅ | `stdout-source.test.ts` `Object.isFrozen`; model + per-source tests |
| 9 | Integration: real Sdk + 4 sources → 3 distinct `LogRecord`s | ⚠️ | `full-log-capture.test.ts` — proves 3 distinct records/sources via **disjoint paths**; does **not** exercise stdout dedup or console→stdout suppression (W1). Criterion met as written; the implicit "no double-capture" claim is under-tested |
| 10 | No regressions; ConsoleSource unchanged after refactor | ✅ | Full suite 150/150; ConsoleSource behavior preserved (now frozen + `source` field, output identical) |

**Net:** 9 of 10 fully proven; #9 met to the letter but its dedup intent is only unit-tested, and
the console→stdout dedup that `WriteGuard` exists for is untested. Ship Phase 4 once W1 (test) and
W2/W3 (docs) are addressed.
