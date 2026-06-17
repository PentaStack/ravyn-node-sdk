# Issue 2 Review — `BaseLogSource` + `ConsoleSource` refactor + `LogSource` contract suite

**Reviewer pass:** `ponytail` (YAGNI/laziness) + `lazy-senior-critic` (correctness/architecture)
**Scope:** Phase 4, Issue 2 (uncommitted working tree)
**Build/typecheck:** clean. **Tests:** 121 passed / 31 suites.

---

## Summary verdict

**Ship with fixes.** The design is sound and matches the architecture contract — `BaseLogSource`
as a Template Method base is explicitly mandated by `docs/ARCHITECTURE.md` §9 and the §19 pattern
map, with four known implementations (Console/Pino/Winston/Stdout) coming, so it clears YAGNI
cleanly and is *not* over-engineering. The contract suite is the right shape and genuinely tests
the port, not implementation details. But two acceptance-criterion deviations and one misleading
test helper should be cleaned up before merge. No correctness bugs that affect runtime behavior.

---

## Blockers

None. Nothing here breaks at runtime, crashes the host, or fails a test.

---

## Warnings

### W1 — Dead `if (this.original)` guard left in `ConsoleSource.doDispose()` (acceptance-criterion miss)
**File:** `src/capture/sources/console-source.ts:21-26` and field at `:7`
**Severity:** warning

The issue spec (`02-base-log-source-contract.md`, lines 26-27 and acceptance criterion line 56)
says ConsoleSource's "own `private original`/`installed` logic is gone" and to "remove ... the
`if (this.original)` guard (now in the base)." The `installed` flag was removed, but `private
original` and the `if (this.original)` guard in `doDispose()` remain.

The base now guarantees `doDispose()` only runs when `installed === true`, which is only set after
`doInstall()` ran and assigned `original`. So inside `doDispose()`, `original` is *always* defined.
The guard branch can never be false — it is dead defensiveness. `original` also no longer needs the
`| undefined` union.

**Fix:**
```ts
private original: typeof console.log = console.log;

protected doDispose(): void {
  console.log = this.original;
}
```
(or keep the field typed `typeof console.log` and assign it in `doInstall()` only; the point is the
guard goes.) This is the literal text of the acceptance criterion, so leaving it is a spec deviation,
not a judgment call.

### W2 — `TestDiagnostics.warnings` getter lies about its contents
**File:** `tests/support/test-diagnostics.ts:14-16`
**Severity:** warning

`warnings` returns `this.lines`, which captures **every** line written by the base `Diagnostics` —
both `warn()` output *and* `record()` (error) output. It is named `warnings` but is really
"all diagnostic lines." Today no test exercises a source that both records an error and warns in the
same instance, so the contract suite's `expect(diagnostics.warnings).toHaveLength(1)` passes. But
the moment a future source emits an internal error via `record()` and *also* hits the double-install
warn path in the same test (entirely plausible for Pino/Stdout sources), this assertion silently
counts the error line as a "warning" and the test's intent is wrong.

**Fix:** either rename the getter to `lines` and assert on that directly (it already exists as a
public field, so the getter adds nothing but a misleading name), or have `Diagnostics.warn()` write
through a separately-observable path. Simplest lazy fix: drop the getter, assert on `.lines`.

### W3 — Two unrelated exports share `test-diagnostics.ts` (one-thing-per-file friction)
**File:** `tests/support/test-diagnostics.ts`
**Severity:** warning (nitpick-adjacent)

The file now exports both the `testDiagnostics()` factory (silent, disabled — used by delivery/
lifecycle tests) and the `TestDiagnostics` class (enabled, line-capturing — used by capture tests).
These are two different things with two different reasons to change. CLAUDE.md's "one thing per
file" applies to test support code too. It is a test helper so the bar is lower, but the cleaner move
(and the one that avoids W2 entirely) is to split the capturing class into its own file. Acceptable
to leave if the team explicitly relaxes the rule for `tests/support/`, but flag it.

---

## Nitpicks

### N1 — Contract suite's "warns once" test doesn't assert *which* warning
**File:** `tests/capture/log-source-contract.test.ts:26-33`
**Severity:** nitpick

`expect(diagnostics.warnings).toHaveLength(1)` proves *a* warning fired but not that it was the
double-install warning. Combined with W2, a source that records one internal error and zero warnings
would also pass this assertion. Tightening to `expect(diagnostics.warnings[0]).toContain('already
installed')` would lock the intent. Minor because the message is currently unambiguous, but it is the
difference between testing the contract and testing a coincidence.

### N2 — `attributes: undefined` is correct here, but note the latent coupling
**File:** `src/capture/sources/console-source.ts:34`
**Severity:** nitpick (no action needed now)

Setting `attributes: undefined` explicitly is **fine** because `tsconfig.json` does **not** enable
`exactOptionalPropertyTypes`. Under the current config, `{ attributes: undefined }` and omitting the
key are equivalent and both satisfy `attributes?: Attributes`. So there is no strictness violation
today. The verified risk: if `exactOptionalPropertyTypes` is ever turned on (it is a reasonable
hardening for a "strongly typed, no unnecessary nullables" codebase), `attributes: undefined` becomes
a type error against `attributes?: Attributes` and every explicit-undefined site breaks. Omitting the
key would be future-proof and arguably more honest ("ConsoleSource has no attributes" → don't write
the field). Not a defect under current config; noting it so the choice is deliberate.

---

## Things that are correctly NOT problems (pre-empting false positives)

- **`Object.freeze` typing.** Verified: `Object.freeze({...})` assigned to a `LogRecord` return type
  preserves the `kind: 'log'` literal and requires no `as`. No strictness violation, satisfies
  §3.6 "immutability at rest." Good.
- **`BaseLogSource` abstraction.** Mandated by §9 and §19; four implementations incoming. Not
  speculative, not over-engineered. Constructor DI of `sink/clock/service/environment/diagnostics`
  as `protected readonly` matches §3.3.
- **`Diagnostics.warn()` placement.** Correct call. `record()` increments the internal-error counter
  (an operator health signal, §17); a double-install is advisory, not an error, so it must *not*
  inflate that counter. `warn()` is the minimum correct primitive, and §17's diagram literally names
  "Diagnostics.warn (debug only)." Not scope creep — it is the right home and the right phase.
- **`LogRecord.source: string` required.** One line, matches spec criterion #8. Fine. (Could be a
  union of known source names later, but `string` is the lazy-correct choice now.)
- **No `any`, no `as`, no comments** across all reviewed files. Confirmed.
- **`guard()` still wraps the patched `console.log`** (`console-source.ts:13-16`) — host-never-crashes
  invariant (§3.1, §17) preserved through the refactor.

---

## Final verdict

**Ship with fixes.**

Must-fix before merge:
1. **W1** — remove the dead `if (this.original)` guard and the `| undefined` on `original`; it is an
   explicit acceptance-criterion item, not a preference.
2. **W2** — fix or remove the misleading `TestDiagnostics.warnings` getter so a future `record()` line
   can't masquerade as a warning.

Should-fix:
3. **W3 / N1** — split the test helper file and tighten the "warns once" assertion to check the
   message. Both cheap, both prevent a future silent-pass.

Everything else is clean and faithful to `docs/ARCHITECTURE.md`. The core design decisions (Template
Method base, contract suite, `warn()` semantics, freeze) are all correct.
