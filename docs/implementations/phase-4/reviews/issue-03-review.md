# Issue 3 Review — `PinoSource` + `WinstonSource` + load-order guard + `createSdk` wiring

**Reviewer lenses:** `ponytail` (YAGNI/laziness ladder) + `lazy-senior-critic` (senior code-review).
**Scope:** the files listed in the Issue 3 review brief.
**Method:** static read against the spec/architecture contract, plus empirical execution against
the real installed peer deps — the `winston.add()` seam, the `pino(dest)` seam, the
symbol-stripping logic — plus `npm run typecheck` (exit 0) and `npx jest` (139 tests, 35 suites,
all pass).

---

## BLOCKER

### B1 — `WinstonSource` is not a Winston `Transport`; `winston.add()` throws and Winston capture silently never works

The spec is explicit (issue §`WinstonSource`, spec §"In scope", spec Code-Style snippet):

> Extends `BaseLogSource` **and** `winston-transport`'s `Transport` base class (peer dep).

The shipped `src/capture/sources/winston-source.ts` extends **only** `BaseLogSource`. It is a
plain object with a `log(info, cb)` method — not an EventEmitter/Writable stream.

`createSdk` then does `winstonModule?.add(winstonSource)` (`src/sdk.ts:205`). I ran this against
the installed `winston@3` peer dep:

```
winston.add(plainObject)  →  throws: "this.transport.on is not a function"
winston.add(new RealTransportSubclass())  →  succeeds, log() fires on winston.info(...)
```

Winston's `add()` calls `.on()` / `.pipe()` on the transport (it must be a stream). A plain
object fails. Because the call sits inside `guard(() => winstonModule?.add(winstonSource))`
(`src/sdk.ts:205`) **with no `onFault` recorder**, the throw is swallowed *fully silently* — it is
not even counted on the internal-error counter, and `debug: true` surfaces nothing either (the
`warn`/`record` path is never reached). Net effect: **the Winston transport is never registered,
no Winston log is ever captured, and the failure is completely invisible**. The headline Phase 4
demo ("uses the default Winston logger captures structured log fields") does not work, and an
operator gets zero signal that it's broken. This is the single most important reason to add the
`onFault` recorder called out in N1.

This passes the test suite only because every Winston test calls `source.log(...)` **directly**,
never through a real `winston.add()` → `winston.info()` path. The contract suite, the unit tests,
and `structured-wiring.test.ts` all bypass the broken seam (the wiring test asserts only that the
accessor returns something with a `.log` method, and tolerates `undefined`).

**The Pino path was probed the same way and is genuinely fine** (so the asymmetry is real, not a
test artifact): `pino(dest)` where `dest = { write(chunk) {...} }` — a plain non-stream object —
calls `dest.write()` with a proper NDJSON line (`{"level":30,...,"msg":"hello"}`). Pino's
destination contract accepts any object with a `write` method; Winston's transport contract
requires a real stream. That is precisely why `PinoSource` (a plain `{write}` object) works and
`WinstonSource` (a plain `{log}` object) does not.

Required fix: `WinstonSource` must extend `winston-transport`'s `Transport` (the spec's intended
design), and the integration test must exercise the real `winston.add(transport)` →
`winston.info()` → sink path so this regression can't reappear. Note that mixing two base classes
(`BaseLogSource` Template Method + `Transport` stream) in TypeScript single-inheritance is exactly
the friction that produced this shortcut — see W3 for the architectural tension worth resolving.

### B2 — `winston-transport` is required by the design but is not a declared dependency

The spec requires extending `winston-transport`'s `Transport`. `winston-transport` is **absent
from `package.json`** (not in `peerDependencies`, `peerDependenciesMeta`, or `devDependencies`) —
confirmed by grep. It currently exists in `node_modules` only transitively via `winston`. Even
after B1 is fixed by importing `winston-transport`, the build/typecheck would have no declared
provider for it. It must be added as an optional `peerDependency` (mirroring `winston`) and a
`devDependency` for authoring/tests. This is also why the current code "had" to avoid the
`Transport` base class — the dep was never wired in.

---

## WARNING

### W1 — `isInstalled()` accessor leaks lifecycle state into the data path; the guard is the wrong tool for the wrong problem

`BaseLogSource.isInstalled()` (`base-log-source.ts:35`) exists solely so `PinoSource.write()`
(`pino-source.ts:22`) and `WinstonSource.log()` (`winston-source.ts:9`) can early-return when not
installed. Two problems:

- **It doesn't match how these sources actually work.** For both Pino and Winston, `doInstall()`
  and `doDispose()` are no-ops (per spec) — the source is "always ready once constructed." The
  install/dispose lifecycle that `BaseLogSource` models has *no behavioral meaning* for a
  push-destination. The `isInstalled()` guard exists only to satisfy the contract suite's
  "stops capturing after dispose()" / "re-enables after install()" assertions
  (`log-source-contract.test.ts:38-53`) — i.e. the code grew a state flag to pass a test that is
  testing a lifecycle these sources don't really have.
- **It's a leaky accessor.** A `protected` getter that exposes a private flag specifically so two
  subclasses can branch on it is the kind of internal-state leak SRP warns against. The cleaner
  shape: keep the `installed` flag entirely private and let `dispose()` flip a behavioral switch
  the subclass already owns (e.g. Winston's real `Transport` removal via `winston.remove`, Pino's
  destination being detached) rather than gating `write`/`log` on a peeked boolean.

This is not a blocker — the guard is correct and harmless — but it is the symptom of forcing two
naturally-stateless push destinations through a Template Method base built for stateful
patch/unpatch sources (`ConsoleSource`, `StdoutSource`). Worth a design note, not a rewrite.

### W2 — `bindSources()` mutates `Sdk` after construction; collaborators should arrive via the constructor (DI principle 3 / immutability principle 5)

`Sdk.bindSources()` (`sdk.ts:53`) sets `this.pinoSource` / `this.winstonSource` *after* the object
is built (`sdk.ts:202`). ARCHITECTURE §3 principle 3 says collaborators arrive via the constructor
and the only wiring place is `createSdk`; principle 5 is immutability-at-rest. There is a real
chicken-and-egg here (`Sdk` *is* the `Sink`, and the sources need that `Sink`, so the sources
can't be constructor args of the thing they consume) — which is the same reason `bindLifecycle`
already exists. So this is a tolerated pattern in this codebase, **but**: `getPinoDestination()`
/ `getWinstonTransport()` will return `undefined` for any caller who somehow holds the `Sdk`
before `bindSources` runs, and the accessors are public. At minimum this post-construction mutation
deserves the same scrutiny as `bindLifecycle`; ideally the sources are constructed first and the
`Sink` is the late-bound one, not the sources. Flagging as a consistency/contract concern, not a
hard bug.

### W3 — Helper functions and the `WinstonModule` interface in `sdk.ts` strain "one thing per file"

`sdk.ts` now hosts `WinstonModule` (interface), `isWinstonModule`, `loadWinston`, `hasModule`,
`isPresent`, plus `Sdk`, `createSdk`. CLAUDE.md: "One thing per file… Interfaces → `interfaces/`."
Verdict from the ponytail lens is nuanced:

- `hasModule` and `isPresent` are fine where they are — trivial local predicates used only by
  `createSdk`. Extracting two one-liners into their own files would be *more* ceremony, not less.
  Leave them.
- `WinstonModule` + `isWinstonModule` + `loadWinston` are a different story: they exist to
  dynamically `require('winston')` and type-narrow it so `winston.add/remove` can be called. Once
  B1 is fixed (the source *is* a `Transport`), most of this can collapse — and the `WinstonModule`
  interface specifically belongs in `interfaces/` per the rule, or disappears entirely if you can
  type the dynamic require against `winston`'s own published types. Right now it's a hand-rolled
  duck-type structural check (`'add' in value && typeof candidate.add === 'function'`) that only
  validates `add`, not `remove` — partial and bespoke. Re-evaluate after B1.

### W4 — `loadWinston()` is called twice and re-`require`s winston on every shutdown

`loadWinston()` runs once at wiring (`sdk.ts:204`) and again inside the `Lifecycle` teardown
closure (`sdk.ts:226`). `require` is cached so it's cheap, but the module reference is already in
scope at wiring time — capturing it once and reusing it in the teardown closure is simpler and
removes the second `typeof require` dance. Minor.

---

## NITPICK

### N1 — `winston.remove(this)` fault isolation: adequately guarded, one observation

`guard(() => winstonModule?.remove(winstonSource))` (`sdk.ts:227`) is wrapped, so a throw from
winston during remove won't crash shutdown — correct per §17. One note: it's guarded **without**
an `onFault` recorder, so a remove failure is fully silent (not even counted), unlike the `add`
path which is also recorder-less. Consider passing `(e) => diagnostics.record(e)` to both
`add`/`remove` guards so transport-wiring failures increment the internal-error counter — that
counter is itself a health signal (§17) and right now the single most important failure (B1's
`add` throwing) is invisible even with the counter.

### N2 — `detectEarlyLoad` fires in `createSdk`, not `init()` — divergence from spec, but defensible

Spec/issue both say `detectEarlyLoad` is called from `init()` "before `createSdk`." The code calls
it inside `createSdk` (`sdk.ts:162`). Consequence: it now also fires for any test that calls
`createSdk` directly. In practice this is harmless (the guard is a pure read + optional warn, and
the `requireCache` is computed there anyway), and arguably *better* — it keeps the load-order check
co-located with the rest of the composition wiring and out of the thin facade. But it is a
documented-behavior divergence; either update the spec note (§"detectEarlyLoad", line ~327) or move
the call to honor it. Pick one so doc and code agree (CLAUDE.md: keep them in sync).

### N3 — `WinstonSource` symbol-stripping is correct (verified) — but the mechanism is non-obvious

`Object.fromEntries(Object.entries(rest))` (`winston-source.ts:24-26`) does real, load-bearing
work: the rest-spread `...rest` *carries* the `Symbol.for('level')` key, and `Object.entries`
silently drops it (entries only enumerate string keys). I verified empirically:

```
input rest keys:    [orderId, nested]  + Symbol(level)
after fromEntries:  [orderId, nested]  (nested object preserved, symbol gone)
```

So: no legitimate non-symbol string key is lost, nested objects survive, and the symbol is
stripped. **The logic is correct.** The concern is readability — a reader sees a no-op
round-trip; the symbol-drop is an accidental-looking side effect of `Object.entries` semantics,
not an expressed intent. A one-line `// ponytail:`-style intent marker would be ideal, but
CLAUDE.md forbids comments — so at minimum the test should assert the symbol-strip *via this exact
path* (it does: `winston-source.test.ts:24`), which is the only guard against someone "simplifying"
it back to `attributes: rest` and silently leaking the symbol into the payload.

### N4 — `pino` is a devDependency but `winston` peer logic has no matching pino dynamic-load path

Asymmetry worth noting: Winston needs `winston.add(this)` (push registration), so `createSdk` does
the dynamic require. Pino needs nothing — the user wires `pino(sdk.getPinoDestination())`
themselves. That's correct and intentional, but it means `getPinoDestination()` returning
`undefined` (when pino isn't in `require.cache` at init) is a real footgun: a user who imports pino
*after* `init()` gets `undefined` back with no diagnostic. Not in scope to fix here, but the
conditional-construction-by-cache-presence design (`sdk.ts:194-199`) has this load-order trap baked
in for both sources. Flag for the spec's Open Question 3/4 follow-up.

---

## `no any` / `no as` audit (CLAUDE.md zero-tolerance)

Checked all new/changed production files. **Clean:**

- `base-log-source.ts`, `pino-source.ts`, `winston-source.ts`, `load-order-guard.ts`: no `any`,
  no `as`, no comments. `unknown` is used correctly (`tryParseJson`, `isRecord`) with proper
  narrowing.
- `sdk.ts`: no `any`, no `as`. `isWinstonModule` / `isPresent` use `value is T` type guards
  (idiomatic, allowed). Dynamic `require('winston')` is typed as `unknown` then narrowed — correct.
- One soft spot: `WinstonModule.add/remove` return `unknown` (fine), but the duck-type guard only
  checks `add` (see W3). Not an `any`/`as` violation.

The test files use `as LogRecord` (e.g. `pino-source.test.ts:18`) — acceptable, test code, but
worth noting the rule technically applies repo-wide; these are the standard "narrow the FakeSink
event" casts already established in Phase 1-3 tests, so consistent with precedent.

`npm run typecheck` was run and exits clean (0). This confirms B2's timing: the current source
imports no `winston-transport`, so typecheck passes today — the missing dep only bites *after* B1's
fix introduces the `import Transport from 'winston-transport'`.

---

## Acceptance-criteria status

| Criterion | Status |
| --- | --- |
| `npm run typecheck` clean | ✅ ran, exit 0 |
| `npx jest` all pass / no regressions | ✅ ran, 139 tests / 35 suites pass (but see B1 — green ≠ working) |
| PinoSource → frozen LogRecord, correct strip | ✅ verified (test + read + real `pino(dest)` seam probe) |
| WinstonSource → frozen LogRecord, strips internals, always calls cb | ✅ as a unit; ❌ **never reached via real winston** (B1) |
| detectEarlyLoad warns / no-throw on undefined | ✅ |
| `Sdk` exposes accessors; conditional construction | ✅ (accessors present; B1 makes winston wiring inert) |
| contract suite passes Pino + Winston | ✅ — but bypasses the broken `winston.add` seam (B1) |
| guard() wrapping; cb always fires | ✅ at unit level |
| no `any`/`as`, no comments, one-thing-per-file | ⚠️ helpers/interface in `sdk.ts` (W3); otherwise clean |
| `winston-transport` declared dep | ❌ missing (B2) |

---

## VERDICT: **Needs rework**

The Winston path — half of the headline feature — is silently non-functional in any real
integration (B1), and the dependency the intended design requires was never declared (B2). The
test suite is green because every Winston test bypasses the one seam that's broken. Fix B1 + B2,
add a real `winston.add → winston.info → sink` integration test, then re-review. The Pino path,
the load-order guard, and the symbol-stripping are solid. W1/W2 are design-debt worth a doc note
but not merge-blockers on their own.

**Review order (entry point → leaves):**

1. `src/sdk.ts`
2. `src/capture/sources/winston-source.ts`
3. `src/capture/sources/pino-source.ts`
4. `src/capture/base-log-source.ts`
5. `src/foundation/load-order-guard.ts`
6. `package.json`
7. `tests/integration/structured-wiring.test.ts`
8. `tests/capture/log-source-contract.test.ts`
9. `tests/capture/winston-source.test.ts`
10. `tests/capture/pino-source.test.ts`
11. `tests/foundation/load-order-guard.test.ts`
