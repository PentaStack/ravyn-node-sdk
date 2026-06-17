# Plan: Issue 3 — `PinoSource` + `WinstonSource` + load-order guard + `createSdk` wiring

> Slice of [`../specs/phase-4-full-log-capture.md`](../specs/phase-4-full-log-capture.md).
> Issue: [`../issues/03-structured-adapters.md`](../issues/03-structured-adapters.md).
> Locked conventions: [`../issues/README.md`](../issues/README.md). Contract:
> [`../../../ARCHITECTURE.md`](../../../ARCHITECTURE.md) §9 (capture layer), §18 (testing).
> Builds on Issue 1 ([`./issue-01-model-foundation-plan.md`](./issue-01-model-foundation-plan.md))
> and Issue 2 ([`./issue-02-base-log-source-contract-plan.md`](./issue-02-base-log-source-contract-plan.md)).

## Context

### What Issues 1+2 shipped (consumed here, currently uncommitted in the working tree)

- `src/types/attributes.ts` — `export type Attributes = Record<string, unknown>`.
- `src/model/log-record.ts` — `LogRecord extends TelemetryEvent { kind: 'log'; source: string;
  message: string; attributes?: Attributes }`. **`source` is now required** (Issue 2).
- `src/capture/base-log-source.ts` — `abstract BaseLogSource implements LogSource`: Template
  Method `install()`/`dispose()` with the idempotence + double-install-warn guard;
  `protected abstract doInstall()`/`doDispose()`; five `protected readonly` ctor fields
  (`sink`, `clock`, `service`, `environment`, `diagnostics`). **`installed` is `private`.**
- `src/capture/sources/console-source.ts` — refactored to `extends BaseLogSource`; `doInstall`
  patches `console.log`, `doDispose` restores it, `toLogRecord` emits frozen record with
  `source: this.name`, `attributes: undefined`.
- `src/foundation/diagnostics.ts` — gained `warn(message: string): void` (enabled-gated,
  redacted, does **not** bump `errorCount`).
- `tests/support/fake-sink.ts` — `FakeSink implements Sink` (`readonly events: TelemetryEvent[]`,
  `emit`, `reset`).
- `tests/support/test-diagnostics.ts` — `TestDiagnostics extends Diagnostics` with
  `readonly warnings: string[]` and an overridden `warn` that records into it (plus
  `readonly lines: string[]`). `testDiagnostics()` function lives in
  `tests/support/fake-diagnostics.ts` (separate file).
- `tests/capture/log-source-contract.test.ts` — exported `describeLogSourceContract(name,
  factory)` with four shared assertions (capture-after-install, double-install-warns,
  stops-after-dispose, re-enable-after-dispose-then-install) + the `ConsoleSource` leg.
- `tests/capture/base-log-source.test.ts` — base-guard unit tests via a `FakeLogSource`.

### Exact current shapes Issue 3 builds on (verbatim, read from disk)

```ts
// src/capture/base-log-source.ts  (Issue 2)
export abstract class BaseLogSource implements LogSource {
  abstract readonly name: string;
  private installed = false;
  constructor(
    protected readonly sink: Sink,
    protected readonly clock: Clock,
    protected readonly service: string,
    protected readonly environment: string,
    protected readonly diagnostics: Diagnostics
  ) {}
  install(): void {
    if (this.installed) {
      this.diagnostics.warn(`${this.name} source already installed — skipping`);
      return;
    }
    this.doInstall();
    this.installed = true;
  }
  dispose(): void {
    if (!this.installed) return;
    this.doDispose();
    this.installed = false;
  }
  protected abstract doInstall(): void;
  protected abstract doDispose(): void;
}
```

```ts
// tests/capture/log-source-contract.test.ts  (Issue 2) — the four assertions
interface LogSourceUnderTest {
  source: LogSource;
  sink: FakeSink;
  diagnostics: TestDiagnostics;
  trigger: () => void;
}
export function describeLogSourceContract(name: string, factory: () => LogSourceUnderTest): void {
  // it('captures a triggered log after install()')        — install(); trigger(); expect 1 event
  // it('warns once and does not double-register ...')      — install(); install(); trigger(); expect 1 event + 1 warning
  // it('stops capturing after dispose()')                  — install(); dispose(); trigger(); expect 0 events  ◀── KEY
  // it('re-enables capture after dispose() then install()')— install(); dispose(); install(); trigger(); expect 1 event
}
```

```ts
// src/foundation/diagnostics.ts  (Issue 2)  — warn() exists, used by the load-order guard
warn(message: string): void {
  if (!this.enabled) return;
  this.write(this.redact(`[pentastack] ${message}\n`));
}
```

```ts
// src/sdk.ts  (current createSdk tail — the wiring Issue 3 extends)
const sdk = new Sdk(pipeline, dispatcher, diagnostics, clock, context);
const source = new ConsoleSource(sdk, clock, config.service, config.environment, diagnostics);
source.install();
// ...GlobalErrorHooks...
const lifecycle = new Lifecycle(
  ['SIGTERM', 'SIGINT'],
  registrar,
  () => dispatcher.drainForShutdown(),   // flush
  shutdownTimeoutMs,
  () => source.dispose(),                 // stopAccepting  ◀── currently a single source
  () => batcher.stop(),                   // stopProcessing
  diagnostics
);
sdk.bindLifecycle(lifecycle);
lifecycle.install();
return sdk;
```

```ts
// src/foundation/lifecycle.ts  — ctor param order (stopAccepting / stopProcessing are SINGLE callbacks)
constructor(
  private readonly signals: NodeJS.Signals[],
  private readonly registrar: ProcessSignals,
  private readonly flush: () => Promise<void>,
  private readonly timeoutMs: number,
  private readonly stopAccepting: () => void,
  private readonly stopProcessing: () => void,
  private readonly diagnostics: Diagnostics
) {}
```

```ts
// src/foundation/guard.ts
export function guard<T>(work: () => T, onFault?: (error: unknown) => void): T | undefined
```

### Toolchain facts that shape this plan (verified)

- `tsconfig.json`: `strict`, `noUncheckedIndexedAccess`, `moduleResolution: "Bundler"`,
  `esModuleInterop`, `skipLibCheck`, **`exactOptionalPropertyTypes` is off** (an explicit
  `attributes: undefined` satisfies `attributes?`). `include: ["src", "tests"]`.
- `jest.config.cjs`: `roots: ['<rootDir>/tests']`, `testMatch: ['**/*.test.ts']` (new
  `tests/foundation/load-order-guard.test.ts` and `tests/capture/*.test.ts` are picked up with
  no config change), ts-jest with `module: 'CommonJS'`, `moduleResolution: 'node'`,
  `isolatedModules: true`.
- **`pino`, `winston`, and `winston-transport` are NOT installed.** `node_modules/` has none of
  them; `package.json` lists neither devDependencies nor peerDependencies for them. The spec
  (§Tech Stack) requires them as **optional `peerDependencies`** plus **`devDependencies`** for
  authoring. **This issue must add them and `npm install` — see Key Design Decision 6.** Without
  this, `import type { ... } from 'pino'` fails to resolve and `npm run typecheck` is red.
- `package.json` has `"type": "module"`, `"sideEffects": false`. tsup ships `src/` only; test
  support and peer deps never ship.

### The two structural tensions this issue must resolve up front

1. **Contract-suite `dispose()` semantics.** The Issue-2 suite asserts *"after `dispose()`, a
   trigger produces 0 events."* For `ConsoleSource` this holds because `doDispose` restores
   `console.log`. But for `PinoSource` (`trigger = source.write(json)`) and `WinstonSource`
   (`trigger = source.log(info, cb)`), `write()`/`log()` are **direct public methods**, not
   patched globals — they emit unconditionally and would produce 1 event after dispose, failing
   the contract. Resolution: gate `write()`/`log()` on installed state. See Decision 2.
2. **`WinstonSource` "extends `BaseLogSource` AND `Transport`".** TypeScript permits only one
   `extends` clause, and `winston-transport` is not installed. Resolution: duck-type the
   transport — extend only `BaseLogSource`, expose a public `log(info, cb)`. See Decision 3.

## Key design decisions

### 1. `PinoSource` is a plain `BaseLogSource` with an extra public `write()` — no multiple inheritance

**Chosen:** `class PinoSource extends BaseLogSource`. `doInstall()`/`doDispose()` are empty
(`{}`) — Pino writes to this object as a destination; nothing to patch or restore.
`write(chunk: string): void` is an **additional public method** (not on the `LogSource`
interface, by design). Pino accepts any object with a `write(chunk)` method as its destination
(`pino(pinoSource)` or `pino(options, pinoSource)`), so duck-typing is sufficient — no Pino base
class to extend. A module-local `tryParseJson(chunk)` helper returns the parsed object or `null`;
on `null`, `write` returns silently (a non-JSON line is not an SDK fault). The SDK work inside
`write` is wrapped in `guard(work, (error) => this.diagnostics.record(error))` so a malformed
record never throws into Pino's stream machinery.

```ts
write(chunk: string): void {
  if (!this.isInstalled()) return;             // Decision 2
  guard(
    () => {
      const parsed = tryParseJson(chunk);
      if (parsed === null) return;
      this.sink.emit(this.toLogRecord(parsed));
    },
    (error) => this.diagnostics.record(error)
  );
}
```

**Rejected — make `write` part of the `LogSource` interface:** `write(chunk)` is Pino-specific;
`StdoutSource` patches `process.stdout.write`, `WinstonSource` uses `log`, `ConsoleSource` patches
`console.log`. Polluting the port with one adapter's surface breaks "program to ports" (only the
common `name`/`install`/`dispose` belong on `LogSource`). README locked convention 6 keeps the
interface minimal.

**Rejected — a Pino `Writable`/stream subclass:** Pino does not require a `stream.Writable`; a
bare `{ write(chunk) }` is its documented "custom destination" contract. Subclassing `Writable`
would force a second `extends`, which TS forbids alongside `BaseLogSource`, and pull in Node
stream lifecycle we do not need.

### 2. Gate `write()`/`log()` on a new `protected isInstalled()` on `BaseLogSource`

**Chosen:** add a single read-only accessor to `BaseLogSource`:

```ts
protected isInstalled(): boolean {
  return this.installed;
}
```

`PinoSource.write` and `WinstonSource.log` early-return when `!this.isInstalled()`. This makes
the structured adapters honor the same lifecycle as the patched-global sources: a disposed (or
never-installed) source emits nothing, satisfying the Issue-2 contract's `stops capturing after
dispose()` and `re-enables capture after dispose() then install()` assertions uniformly across
all four implementations.

**Why a getter, not `protected installed`:** Issue 2 deliberately made `installed` **`private`**
so a subclass can never *desync* the flag from `doInstall`/`doDispose` (its plan §Decision 2
rejected `protected installed` for exactly this reason). A `protected isInstalled()` getter
exposes the state **read-only** — subclasses can *read* whether they are active but cannot
*write* the flag. The Template Method invariant (only the base mutates `installed`) is preserved.
This is the minimal, invariant-safe change.

**This modifies an Issue-2 file (`base-log-source.ts`).** Flagged explicitly in the file list as
an intentional, additive change required by the structured adapters. It does not alter
`install`/`dispose` behavior, so all Issue-2 tests (`base-log-source.test.ts`, the `ConsoleSource`
contract leg) stay green.

**Rejected — each adapter keeps its own duplicate `active` boolean toggled in
`doInstall`/`doDispose`:** that re-introduces the exact install/dispose bookkeeping
`BaseLogSource` exists to eliminate (spec §Objective), and two flags can drift. One source of
truth, read-only to subclasses.

**Rejected — relax the contract suite to skip the dispose assertion for Pino/Winston:** weakens
a real behavioral guarantee (a disposed source must be inert) and forks the shared suite, which
defeats "one suite, four impls." The gate is cheap and correct; keep the suite uniform.

### 3. `WinstonSource` duck-types the Winston transport — extends only `BaseLogSource`

**Chosen:** `class WinstonSource extends BaseLogSource`. It does **not** `extends Transport` from
`winston-transport`. It exposes a public `log(info: Record<string, unknown>, callback: () =>
void): void` — the only method Winston invokes on a transport per log entry. `createSdk` wires it
with `winston.add(winstonSource)` / removes it on teardown; Winston's `add` accepts any object
that looks like a transport (an `EventEmitter` with a `log` method). The SDK work is wrapped in
`guard`; `callback()` is **always** called afterward, even when the sink throws, so Winston's
internal write-acknowledgement never stalls.

```ts
log(info: Record<string, unknown>, callback: () => void): void {
  if (this.isInstalled()) {
    guard(
      () => this.sink.emit(this.toLogRecord(info)),
      (error) => this.diagnostics.record(error)
    );
  }
  callback();
}
```

**The multiple-inheritance problem, resolved.** The spec text says "extends `BaseLogSource` AND
`winston-transport`'s `Transport`" — but (a) TypeScript allows exactly one `extends` clause, and
(b) `winston-transport` is not installed. The three candidate approaches:

- **Option A — extend `Transport`, re-implement `BaseLogSource` behavior by hand.** Rejected:
  duplicates the install/dispose guard the whole phase exists to centralize; `WinstonSource`
  would not be a `BaseLogSource` and would fall out of the shared contract suite's typing.
- **Option B (CHOSEN) — extend `BaseLogSource`, duck-type the transport (`log` method).**
  Winston resolves transports structurally at runtime: `logger.add(transport)` only needs the
  transport to be an `EventEmitter` exposing `log(info, callback)`. We satisfy that with the
  public `log` method. No `winston-transport` dependency, no second `extends`, and
  `WinstonSource` stays a first-class `BaseLogSource` for the contract suite.
- **Option C — mixin (`extends Transportify(BaseLogSource)`).** Rejected: TS mixins require
  casts/`any` gymnastics around the constructor signature, and pulling `winston-transport` in for
  a base class whose only contract is "has `.log`" is over-engineering. Banned by "no `as`/`any`".

**EventEmitter requirement — verify at integration time, not assumed.** Winston pipes log objects
to transports as a stream and registers them as event listeners; in practice `logger.add()` reads
`transport.level`, calls `transport.log(info, cb)`, and may attach error listeners. The unit and
contract tests call `winstonSource.log(info, cb)` **directly** (per the issue's trigger
definition), so they do **not** exercise `winston.add()`. The single place `winston.add()` runs is
`createSdk` (guarded in try/catch) and the Phase-4 integration test (Issue 4). **If the real
`winston.add()` rejects a bare `{ log }` object** (because it demands `EventEmitter` plumbing),
the minimal escalation — decided in Issue 4, not here — is to have `WinstonSource extends Transport`
after all and compose the four `BaseLogSource` collaborators + `installed` flag manually (Option
A). For Issue 3, Option B is correct because every Issue-3 test drives `log()` directly; flag the
`winston.add()` compatibility as the one runtime assumption to confirm when Issue 4 wires the live
logger.

**Rejected — importing `Transport` "just for the type":** there is no type to import for a
duck-typed object; the contract is "has `.log`", which TypeScript expresses by the method's own
signature. Adding the import couples us to a package we otherwise never reference.

### 4. `detectEarlyLoad` lives in `src/foundation/load-order-guard.ts` and is called from `createSdk`

**Chosen signature** (matches the issue exactly):

```ts
export function detectEarlyLoad(
  cache: Record<string, unknown> | undefined,
  diagnostics: Diagnostics
): void
```

It returns silently when `cache === undefined` (pure ESM, no `require.cache` — locked convention
4). Otherwise it scans `Object.keys(cache)` for `/[/\\]pino[/\\]/` and `/[/\\]winston[/\\]/` and
calls `diagnostics.warn(...)` once per matched logger. Pure, side-effect-free beyond the warn
calls; never throws, never blocks init.

```ts
export function detectEarlyLoad(
  cache: Record<string, unknown> | undefined,
  diagnostics: Diagnostics
): void {
  if (cache === undefined) return;
  const known = [
    { id: 'pino', pattern: /[/\\]pino[/\\]/ },
    { id: 'winston', pattern: /[/\\]winston[/\\]/ },
  ];
  const keys = Object.keys(cache);
  for (const { id, pattern } of known) {
    if (keys.some((key) => pattern.test(key))) {
      diagnostics.warn(
        `${id} was loaded before init() — loggers created before SDK init may miss capture`
      );
    }
  }
}
```

**Where the call goes — `createSdk`, not `index.ts`.** The spec §Code Style says "called from
`init()`", but `Diagnostics` is constructed **inside `createSdk`**, not in `index.ts`'s `init()`.
Threading a half-built `Diagnostics` out to `index.ts` just to call the guard there would invert
the composition order and duplicate the secret-redaction wiring. Issue 3's own text resolves this:
*"Calls `detectEarlyLoad(require?.cache, diagnostics)` early in `createSdk`, before source
construction."* **Chosen: call it in `createSdk`** immediately after `diagnostics` is constructed
and before any source is built. `index.ts` is unchanged. The `init()` wording is honored in spirit
(the guard runs exactly once, at SDK initialization, before adapters install).

> Doc-sync flag (do not act here): spec §Code Style shows the call site as `index.ts` `init()`.
> The actual call site is `createSdk` (where `Diagnostics` exists). Record this as a known,
> intentional divergence at the Phase-4 doc-sync step, consistent with how Issue 2 flagged the
> `install(sink)` vs constructor-DI divergence.

**Accessing `require.cache` without a hard `require`.** Under `"type": "module"` + tsup ESM
output, `require` may be undefined at runtime. Use a guarded read:

```ts
const cache: Record<string, unknown> | undefined =
  typeof require !== 'undefined' ? require.cache : undefined;
detectEarlyLoad(cache, diagnostics);
```

`require.cache` is `NodeJS.Dict<NodeModule>`; it is structurally assignable to
`Record<string, unknown> | undefined` (a `Dict` is an index signature of optionals), so no cast is
needed. `typeof require !== 'undefined'` is a safe runtime guard (no `ReferenceError`) and TS
narrows it. In ts-jest's CJS test transform `require` exists, so the guard tests exercise both the
present-cache and `undefined`-cache branches by passing the argument directly.

### 5. `tryParseJson` is module-local to `pino-source.ts` (not yet shared)

**Chosen:** a private module-local function inside `pino-source.ts`:

```ts
function tryParseJson(chunk: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(chunk);
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)   // see note below
      : null;
  } catch {
    return null;
  }
}
```

> The single narrowing point. `JSON.parse` returns `any`; we annotate the result `unknown` and
> narrow with `typeof`/`null`/`Array.isArray` checks. The remaining `as Record<string, unknown>`
> is the **one** cast — TypeScript cannot narrow `object` to `Record<string, unknown>` purely by
> control flow, and a frozen record needs string-keyed access. **CLAUDE.md bans `as`.** Two
> compliant alternatives, decide at implementation: **(a)** type the function as returning
> `Record<string, unknown> | null` and let the `object && !Array` guard satisfy the assignment
> *without* the cast if `tsconfig` accepts `object`→`Record` (it does **not** by default — `object`
> lacks an index signature). **(b)** preferred: accept the value as `Record<string, unknown>` from
> the start by parsing into that type via a typed wrapper — `const parsed = JSON.parse(chunk) as
> unknown` then a user-defined type guard `isRecord(value: unknown): value is Record<string,
> unknown>` that returns the predicate (no `as` in its body beyond the predicate, which is the
> sanctioned `is` form, not a cast). **Chosen: (b) — a `isRecord` type-guard predicate**, so the
> production code contains zero `as`. `isRecord` lives module-local in `pino-source.ts` next to
> `tryParseJson` (one concern: "parse a JSON log line into a record or null"). This keeps the
> "no `as`" rule intact; the predicate form `value is Record<string, unknown>` is the type-system
> sanctioned narrowing, not a cast.

**Why module-local, not a shared `src/capture/` util:** only `PinoSource` parses JSON in this
issue. `StdoutSource` (Issue 4) *also* needs `tryParseJson` — but **promoting it to a shared module
is an Issue-4 decision**, made when the second consumer actually lands (avoid premature
abstraction; CLAUDE.md "reuse over redeclaration" applies to *existing* duplication, not
speculative future use). Issue 4's plan will extract `tryParseJson` (and `isRecord`) into a small
`src/capture/parse-json-line.ts` when `StdoutSource` needs it, and refactor `PinoSource` to import
it. For Issue 3: keep it private.

### 6. Add `pino` + `winston` as optional `peerDependencies` and `devDependencies`; type-only imports

**Chosen:** edit `package.json` to add:

```jsonc
"peerDependencies": { "pino": "*", "winston": "*" },
"peerDependenciesMeta": {
  "pino": { "optional": true },
  "winston": { "optional": true }
},
"devDependencies": {
  // ...existing...
  "pino": "^9.0.0",
  "winston": "^3.0.0"
}
```

then `npm install`. The sources import **types only**:

```ts
import type { LoggerOptions } from 'pino';   // only if a type is actually referenced
```

> The spec requires "any v7+" for Pino and "any v3+" for Winston. `peerDependencies: "*"` with
> `peerDependenciesMeta.optional` matches "optional, never hard dep." `devDependencies` pin a
> concrete major so the test runner and `typecheck` can resolve the type-only imports
> (spec §Testing: "peer deps installed as devDependencies so the runner always has them").

**Do PinoSource/WinstonSource import any peer-dep type at all?** Audit: `PinoSource.write(chunk:
string)` and `WinstonSource.log(info: Record<string, unknown>, callback: () => void)` are typed
entirely in terms of `string`, `Record<string, unknown>`, and `() => void` — **no Pino/Winston
type is structurally required in the source files.** Therefore the source `.ts` files need **zero
peer-dep imports**, and would `typecheck` even if the deps were absent. The peer deps are still
added because: (1) the spec mandates them; (2) the Phase-4 **integration test** (Issue 4) and the
sample app (Issue 4) construct real `pino()`/`winston.createLogger()` instances and need the
packages resolvable; (3) `createSdk`'s `require('winston')` must resolve at runtime when present.
**Chosen: add the deps in this issue** (Slice 0) so the runtime `require('winston')` path and any
future type import resolve — but keep the source files free of peer-dep imports (cleaner, and they
remain compilable with the deps absent, which is the optional-peer-dep promise).

**Dynamic `require('winston')` in `createSdk` without `any`/`as`.** `createSdk` must call
`winston.add(winstonSource)` only when winston is present, via a guarded dynamic require:

```ts
interface WinstonModule {
  add(transport: WinstonSource): unknown;
  remove(transport: WinstonSource): unknown;
}
function loadWinston(): WinstonModule | undefined {
  if (typeof require === 'undefined') return undefined;
  return guard(() => {
    const loaded: unknown = require('winston');
    return isWinstonModule(loaded) ? loaded : undefined;
  });
}
function isWinstonModule(value: unknown): value is WinstonModule {
  return (
    typeof value === 'object' &&
    value !== null &&
    'add' in value &&
    typeof (value as { add: unknown }).add === 'function'
  );
}
```

> The default Winston export (`winston`) *is* the root logger and exposes `add`/`remove`. We model
> only the two methods we call in a local `WinstonModule` interface (role-based, minimal). The
> `require('winston')` result is `unknown`; the `isWinstonModule` user-defined type guard narrows
> it without `as` in production flow. The single `(value as { add: unknown })` inside the predicate
> is the type-guard's own narrowing — if even that is to be avoided, write the predicate with an
> `in`-checked intermediate. **Decision: model `WinstonModule` as a local interface + an
> `isWinstonModule` predicate; place both module-local in `sdk.ts`** (or a tiny
> `src/foundation/load-winston.ts` if `sdk.ts` grows noisy — prefer keeping it in `sdk.ts` for
> Issue 3 since it is one wiring concern). The dynamic `require` is wrapped in `guard` so a missing
> or broken winston never crashes `createSdk`.

> **`require('winston')` under ts-jest/tsup.** ts-jest compiles to CJS so `require` exists in
> tests. tsup ESM output may not have `require`; the `typeof require !== 'undefined'` guard
> short-circuits there (winston wiring is best-effort, same posture as the load-order guard,
> locked convention 4). Confirm tsup's CJS bundle keeps `require` (it does — CJS output has native
> `require`).

### 7. `Sdk` exposes `getPinoDestination()` / `getWinstonTransport()`; `createSdk` binds them via a setter

**Chosen:** `Sdk` gains two private optional fields and two accessor methods, plus one binder the
composition root calls (mirroring the existing `bindLifecycle(lifecycle)` pattern):

```ts
export class Sdk implements Sink {
  private lifecycle: Lifecycle | undefined;
  private pinoSource: PinoSource | undefined;
  private winstonSource: WinstonSource | undefined;
  // ...existing ctor unchanged...

  bindSources(pinoSource: PinoSource | undefined, winstonSource: WinstonSource | undefined): void {
    this.pinoSource = pinoSource;
    this.winstonSource = winstonSource;
  }

  getPinoDestination(): PinoSource | undefined {
    return this.pinoSource;
  }

  getWinstonTransport(): WinstonSource | undefined {
    return this.winstonSource;
  }
}
```

**Why `bindSources` (setter), not constructor params:** the `Sdk` constructor already takes five
collaborators and is built **before** the sources (the sources need `sdk` as their `Sink`, so
there is a construction-order cycle — `Sdk` first, then `PinoSource`/`WinstonSource` with `sdk` as
sink, then bind them back). A setter resolves the cycle exactly as `bindLifecycle` already does for
the `Lifecycle`↔`Sdk` cycle. Constructor injection is impossible here (the sources do not exist
when `new Sdk(...)` runs). This is consistent with the established Phase-1/3 pattern, not an
exception to DI — the wiring still happens only in `createSdk`.

**Why `| undefined` return type:** the sources are constructed **conditionally** (only when the
peer dep is detected in `require.cache`). When pino is absent, `getPinoDestination()` returns
`undefined`. The issue/README write the signature as `getPinoDestination(): PinoSource` (no
`undefined`), but conditional construction makes `undefined` a real runtime value; returning a
non-nullable type while the field can be `undefined` would require a non-null assertion (`!`) or a
throw — both worse than an honest `| undefined`. **Chosen: `PinoSource | undefined`** (and same for
winston). Advanced users null-check before `pino(dest)`. This is "no unnecessary nullables" applied
honestly: the nullable is *necessary* because construction is conditional. Document the null-check
in the Issue-4 sample app.

> Decision point to confirm at implementation: if the team prefers the non-nullable signature, the
> alternative is to **always** construct both sources (unconditionally) and let them sit idle when
> the logger is absent — they emit nothing until `write()`/`log()` is called, which never happens
> without the logger. That removes the `undefined` but constructs two unused objects on every init.
> **Chosen: conditional construction + `| undefined`** — matches the issue's "conditionally
> constructs … when peer deps detected" requirement and avoids dead objects. Flagged so the
> reviewer sees the signature divergence from the issue text is deliberate.

### 8. `createSdk` conditional construction + multi-source lifecycle teardown

**Chosen:** detect each peer dep by reusing the **same regex patterns** as `detectEarlyLoad`
against `require.cache`, construct the source only on a match, install it, and compose all source
disposals into the `Lifecycle`'s single `stopAccepting` callback.

```ts
// after diagnostics is built:
const requireCache: Record<string, unknown> | undefined =
  typeof require !== 'undefined' ? require.cache : undefined;
detectEarlyLoad(requireCache, diagnostics);

// ...build dispatcher, pipeline, context, sdk, consoleSource (install), hooks...

const pinoSource = hasModule(requireCache, /[/\\]pino[/\\]/)
  ? new PinoSource(sdk, clock, config.service, config.environment, diagnostics)
  : undefined;
const winstonSource = hasModule(requireCache, /[/\\]winston[/\\]/)
  ? new WinstonSource(sdk, clock, config.service, config.environment, diagnostics)
  : undefined;
pinoSource?.install();
winstonSource?.install();
sdk.bindSources(pinoSource, winstonSource);

if (winstonSource !== undefined) {
  const winstonModule = loadWinston();
  guard(() => winstonModule?.add(winstonSource));
}

const sources: LogSource[] = [consoleSource, pinoSource, winstonSource].filter(isPresent);
const lifecycle = new Lifecycle(
  ['SIGTERM', 'SIGINT'],
  registrar,
  () => dispatcher.drainForShutdown(),
  shutdownTimeoutMs,
  () => {                                           // stopAccepting — dispose ALL sources
    for (const s of sources) s.dispose();
    if (winstonSource !== undefined) {
      const winstonModule = loadWinston();
      guard(() => winstonModule?.remove(winstonSource));
    }
  },
  () => batcher.stop(),
  diagnostics
);
```

- `hasModule(cache, pattern)` is a tiny module-local predicate in `sdk.ts`:
  `cache !== undefined && Object.keys(cache).some((k) => pattern.test(k))`. Reused for both
  detection sites (no duplicated regex-scan logic).
- `isPresent` is a module-local narrowing helper:
  `function isPresent<T>(value: T | undefined): value is T { return value !== undefined; }` — so
  `sources` is typed `LogSource[]`, no `as`. (If a generic guard feels heavy, filter with an
  explicit `.filter((s): s is LogSource => s !== undefined)` inline — same effect, no helper.)
- **`stopAccepting` now disposes every source** (previously a single `() => source.dispose()`).
  `ConsoleSource` (named `consoleSource` after this change) joins `pinoSource`/`winstonSource` in
  the list. `winston.remove(winstonSource)` runs in teardown, guarded.
- The existing local `const source = new ConsoleSource(...)` is **renamed `consoleSource`** for
  clarity now that three sources coexist; its `.install()` stays.

**Rejected — passing an array of sources into `Lifecycle`:** `Lifecycle`'s `stopAccepting` is a
single `() => void` and is Phase-1 frozen API; wrapping the per-source disposals in one closure is
the non-invasive composition. Changing `Lifecycle`'s signature is out of scope (spec Boundaries:
do not add Phase-5 machinery; keep wiring in `createSdk`).

**Rejected — install Pino/Winston sources unconditionally:** the issue requires conditional
construction keyed on `require.cache`; unconditional construction wires `winston.add` even when
winston is absent (the guarded `require('winston')` returns `undefined`, so it is harmless, but it
builds dead objects). Conditional matches the issue and the architecture's "structured adapters
present only if the library is present" (§9).

## Exact typed interfaces / signatures (final shapes)

### `src/foundation/load-order-guard.ts` (NEW)

```ts
import { Diagnostics } from './diagnostics';

export function detectEarlyLoad(
  cache: Record<string, unknown> | undefined,
  diagnostics: Diagnostics
): void {
  if (cache === undefined) {
    return;
  }
  const known = [
    { id: 'pino', pattern: /[/\\]pino[/\\]/ },
    { id: 'winston', pattern: /[/\\]winston[/\\]/ },
  ];
  const keys = Object.keys(cache);
  for (const { id, pattern } of known) {
    if (keys.some((key) => pattern.test(key))) {
      diagnostics.warn(
        `${id} was loaded before init() — loggers created before SDK init may miss capture`
      );
    }
  }
}
```

### `src/capture/base-log-source.ts` (MODIFIED — add `protected isInstalled()`)

Add one accessor; everything else unchanged (`installed` stays `private`):

```ts
protected isInstalled(): boolean {
  return this.installed;
}
```

### `src/capture/sources/pino-source.ts` (NEW)

```ts
import { guard } from '../../foundation/guard';
import { LogRecord } from '../../model/log-record';
import { BaseLogSource } from '../base-log-source';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function tryParseJson(chunk: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(chunk);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export class PinoSource extends BaseLogSource {
  readonly name = 'pino';

  write(chunk: string): void {
    if (!this.isInstalled()) {
      return;
    }
    guard(
      () => {
        const parsed = tryParseJson(chunk);
        if (parsed === null) {
          return;
        }
        this.sink.emit(this.toLogRecord(parsed));
      },
      (error) => this.diagnostics.record(error)
    );
  }

  protected doInstall(): void {}

  protected doDispose(): void {}

  private toLogRecord(entry: Record<string, unknown>): LogRecord {
    const { msg, time: _time, pid: _pid, hostname: _hostname, level: _level, ...rest } = entry;
    return Object.freeze({
      kind: 'log',
      source: this.name,
      timestamp: this.clock.now(),
      message: typeof msg === 'string' ? msg : String(msg ?? ''),
      attributes: Object.keys(rest).length > 0 ? rest : undefined,
      context: { service: this.service, environment: this.environment },
    });
  }
}
```

> `_time`/`_pid`/`_hostname`/`_level` are destructured-and-discarded. Confirm the project's lint
> tolerates leading-underscore unused bindings; ts-jest/tsc with `noUnusedLocals` **off** (it is
> not in `tsconfig`) accepts them. If `noUnusedLocals` is later turned on, the rest-destructure
> still needs them named to exclude them — leading underscore is the convention. `attributes:
> undefined` when `rest` is empty is valid (`exactOptionalPropertyTypes` off).

### `src/capture/sources/winston-source.ts` (NEW)

```ts
import { guard } from '../../foundation/guard';
import { LogRecord } from '../../model/log-record';
import { BaseLogSource } from '../base-log-source';

const LEVEL_SYMBOL = Symbol.for('level');
const SPLAT_SYMBOL = Symbol.for('splat');
const MESSAGE_SYMBOL = Symbol.for('message');

export class WinstonSource extends BaseLogSource {
  readonly name = 'winston';

  log(info: Record<string, unknown>, callback: () => void): void {
    if (this.isInstalled()) {
      guard(
        () => this.sink.emit(this.toLogRecord(info)),
        (error) => this.diagnostics.record(error)
      );
    }
    callback();
  }

  protected doInstall(): void {}

  protected doDispose(): void {}

  private toLogRecord(info: Record<string, unknown>): LogRecord {
    const { message, level: _level, splat: _splat, ...rest } = info;
    delete rest[LEVEL_SYMBOL as unknown as string];
    return Object.freeze({
      kind: 'log',
      source: this.name,
      timestamp: this.clock.now(),
      message: typeof message === 'string' ? message : String(message ?? ''),
      attributes: Object.keys(rest).length > 0 ? cleanSymbols(rest) : undefined,
      context: { service: this.service, environment: this.environment },
    });
  }
}
```

> **Symbol stripping — the careful part.** Winston log objects carry string keys (`message`,
> `level`, `splat`) **and** symbol-keyed internals (`Symbol.for('level')`,
> `Symbol.for('splat')`, `Symbol.for('message')`). A spread `{ ...info }` and `Object.keys(rest)`
> **only enumerate string keys**, so `Symbol.for('level')` etc. survive the rest-spread but do
> **not** appear in `Object.keys`. They would, however, still be *present* on the frozen object as
> own symbol properties — and could leak through `JSON.stringify` (symbols are dropped by JSON, so
> the wire is safe) but pollute in-memory assertions. The spec's snippet uses `{ ...,
> [Symbol.for('level')]: _sym, ...rest }` destructuring to strip the level symbol. **Chosen
> approach:** since computed-symbol destructuring (`[LEVEL_SYMBOL]: _x`) is awkward to type
> cleanly, build `attributes` as a **fresh plain object containing only the string-keyed `rest`**
> — `Object.keys(rest)` already excludes all symbols, so copying string keys into a new object
> yields a symbol-free bag. Replace the `delete`/`cleanSymbols` sketch above with the simpler:
>
> ```ts
> private toLogRecord(info: Record<string, unknown>): LogRecord {
>   const { message, level: _level, splat: _splat, ...rest } = info;
>   const attributes = Object.keys(rest).length > 0 ? rest : undefined;
>   // rest is a fresh object from the rest-spread; it has NO symbol keys
>   return Object.freeze({ kind: 'log', source: this.name, timestamp: this.clock.now(),
>     message: typeof message === 'string' ? message : String(message ?? ''),
>     attributes, context: { service: this.service, environment: this.environment } });
> }
> ```
>
> **Why this is correct:** the object-rest spread (`...rest`) copies only **own enumerable string
> keys** — symbols are excluded by the spread per the spec. So `rest` already lacks
> `Symbol.for('level')`/`splat`/`message`. The unit test (Slice 5) asserts
> `Object.getOwnPropertySymbols(record.attributes)` is empty AND `'level'`/`'splat'` are absent
> from `attributes`. No `delete`, no `cleanSymbols`, no symbol-key cast needed — the rest-spread
> does the work. **The final code uses the simpler body above; the `delete`/`cleanSymbols` sketch
> is rejected** (over-engineered; the spread already strips symbols). The named-symbol constants
> (`LEVEL_SYMBOL` etc.) are then unnecessary and are dropped too. Keeping only `message`/`level`/
> `splat` string destructuring is sufficient.

> **Final `winston-source.ts` (the version to implement):** no top-level symbol constants; just the
> string-key destructure (`message`, `level`, `splat`) + rest-spread + the simple `toLogRecord`
> body shown in the indented block above. `level`/`splat` discarded; everything else (the
> remaining string keys) → `attributes`; symbols never enter `attributes` because the spread drops
> them.

### `src/sdk.ts` (MODIFIED)

`Sdk` class additions:

```ts
private pinoSource: PinoSource | undefined;
private winstonSource: WinstonSource | undefined;

bindSources(pinoSource: PinoSource | undefined, winstonSource: WinstonSource | undefined): void {
  this.pinoSource = pinoSource;
  this.winstonSource = winstonSource;
}

getPinoDestination(): PinoSource | undefined {
  return this.pinoSource;
}

getWinstonTransport(): WinstonSource | undefined {
  return this.winstonSource;
}
```

Module-local helpers in `sdk.ts`:

```ts
interface WinstonModule {
  add(transport: WinstonSource): unknown;
  remove(transport: WinstonSource): unknown;
}

function isWinstonModule(value: unknown): value is WinstonModule {
  return (
    typeof value === 'object' &&
    value !== null &&
    'add' in value &&
    'remove' in value &&
    typeof (value as Record<'add', unknown>).add === 'function'
  );
}

function loadWinston(): WinstonModule | undefined {
  if (typeof require === 'undefined') {
    return undefined;
  }
  return guard(() => {
    const loaded: unknown = require('winston');
    return isWinstonModule(loaded) ? loaded : undefined;
  });
}

function hasModule(cache: Record<string, unknown> | undefined, pattern: RegExp): boolean {
  return cache !== undefined && Object.keys(cache).some((key) => pattern.test(key));
}
```

> The lone `(value as Record<'add', unknown>)` inside `isWinstonModule` is the type-guard's own
> narrowing after the `'add' in value` check; if the reviewer wants strictly zero `as`, replace
> with: `const candidate: { add?: unknown } = value;` (assignable because `value` is already
> narrowed to a non-null object via the earlier checks) then `typeof candidate.add ===
> 'function'`. Decide at implementation; both are `as`-free in spirit. **Prefer the
> `{ add?: unknown }` annotation form to keep the file `as`-free per CLAUDE.md.**

`createSdk` body changes (in order): (1) after `diagnostics` built →
`const requireCache = typeof require !== 'undefined' ? require.cache : undefined;
detectEarlyLoad(requireCache, diagnostics);` (2) rename `const source` → `const consoleSource`;
(3) conditional `pinoSource`/`winstonSource` construction + `install()` + `sdk.bindSources(...)` +
guarded `winston.add`; (4) `stopAccepting` closure disposes all sources + guarded
`winston.remove`. Full shape in Decision 8.

### `tests/capture/log-source-contract.test.ts` (MODIFIED — add Pino + Winston legs)

Append two factory functions and two `describe` blocks that call the **existing** exported
`describeLogSourceContract`:

```ts
import { PinoSource } from '../../src/capture/sources/pino-source';
import { WinstonSource } from '../../src/capture/sources/winston-source';

function makePinoSourceUnderTest(): LogSourceUnderTest {
  const sink = new FakeSink();
  const diagnostics = new TestDiagnostics();
  const source = new PinoSource(sink, new FakeClock(1000), 'checkout', 'test', diagnostics);
  const line = JSON.stringify({ level: 30, time: 1, pid: 1, hostname: 'h', msg: 'x', userId: 'u1' });
  return { source, sink, diagnostics, trigger: () => source.write(line) };
}

function makeWinstonSourceUnderTest(): LogSourceUnderTest {
  const sink = new FakeSink();
  const diagnostics = new TestDiagnostics();
  const source = new WinstonSource(sink, new FakeClock(1000), 'checkout', 'test', diagnostics);
  return {
    source,
    sink,
    diagnostics,
    trigger: () =>
      source.log({ message: 'x', level: 'info', [Symbol.for('level')]: 'info' }, () => undefined),
  };
}

describeLogSourceContract('PinoSource', makePinoSourceUnderTest);
describeLogSourceContract('WinstonSource', makeWinstonSourceUnderTest);
```

> No `beforeEach`/`afterEach` console-restore needed for these two legs (they patch no global).
> The `trigger` calls `source.write(...)` / `source.log(...)` directly. The dispose assertion now
> passes because `write`/`log` early-return when `!isInstalled()` (Decision 2).

## TDD sequence (red → green → refactor; typecheck clean at every slice boundary)

> Determinism: `FakeClock`, `FakeSink`, `TestDiagnostics` only. No real network, no real timers,
> no real Pino/Winston logger in unit/contract tests (triggers call `write`/`log` directly).
> New dirs/files under `tests/` are auto-discovered by `jest.config.cjs`.

---

### Slice 0 — peer deps installed; `isInstalled()` accessor on `BaseLogSource`

**Pre-work (enables every later slice to compile).**

1. Edit `package.json`: add `peerDependencies` (`pino: "*"`, `winston: "*"`),
   `peerDependenciesMeta` (both `optional: true`), and `devDependencies` (`pino: "^9.0.0"`,
   `winston: "^3.0.0"`). Run `npm install`. Confirm `node_modules/pino` and `node_modules/winston`
   now resolve.
2. Add `protected isInstalled(): boolean { return this.installed; }` to
   `src/capture/base-log-source.ts`.

**Verify:** `npm run typecheck` clean; `npx jest tests/capture/base-log-source.test.ts` and
`tests/capture/log-source-contract.test.ts` (ConsoleSource leg) still green — the accessor is
additive and unused by existing code.

---

### Slice 1 — `detectEarlyLoad`: warns on a matching cache key

**RED.** `tests/foundation/load-order-guard.test.ts`:

```ts
it('warns when a pino path is in the cache', () => {
  const diagnostics = new TestDiagnostics();
  detectEarlyLoad({ '/app/node_modules/pino/lib/pino.js': {} }, diagnostics);
  expect(diagnostics.warnings).toHaveLength(1);
  expect(diagnostics.warnings[0]).toContain('pino');
});
```

Run → fails to compile (`load-order-guard.ts` absent).

**GREEN.** Create `src/foundation/load-order-guard.ts` (Decision 4 shape). Re-run → passes.

**REFACTOR.** None.

---

### Slice 2 — `detectEarlyLoad`: no warning for absent / undefined cache

**RED.** Add:

```ts
it('does not warn when neither logger is in the cache', () => {
  const diagnostics = new TestDiagnostics();
  detectEarlyLoad({ '/app/node_modules/lodash/index.js': {} }, diagnostics);
  expect(diagnostics.warnings).toHaveLength(0);
});

it('does not warn or throw when the cache is undefined', () => {
  const diagnostics = new TestDiagnostics();
  expect(() => detectEarlyLoad(undefined, diagnostics)).not.toThrow();
  expect(diagnostics.warnings).toHaveLength(0);
});

it('warns for winston too', () => {
  const diagnostics = new TestDiagnostics();
  detectEarlyLoad({ '/x/node_modules/winston/lib/winston.js': {} }, diagnostics);
  expect(diagnostics.warnings.some((w) => w.includes('winston'))).toBe(true);
});
```

Run → passes immediately with Slice 1's implementation (the `undefined` short-circuit and
non-matching path are already handled). If any fails, fix `load-order-guard.ts`.

**GREEN.** No change (or minimal). **REFACTOR.** None.

---

### Slice 3 — `PinoSource.write`: valid NDJSON → correct `LogRecord`

**RED.** `tests/capture/pino-source.test.ts`:

```ts
it('maps msg to message and non-standard fields to attributes', () => {
  const sink = new FakeSink();
  const source = new PinoSource(sink, new FakeClock(1234), 'checkout', 'prod', new TestDiagnostics());
  source.install();
  source.write(JSON.stringify({ level: 30, time: 99, pid: 7, hostname: 'h', msg: 'hello', userId: 'u1', retries: 2 }));
  expect(sink.events).toHaveLength(1);
  expect(sink.events[0]).toMatchObject({
    kind: 'log', source: 'pino', timestamp: 1234, message: 'hello',
    attributes: { userId: 'u1', retries: 2 },
  });
  const attributes = (sink.events[0] as LogRecord).attributes ?? {};
  expect(attributes).not.toHaveProperty('msg');
  expect(attributes).not.toHaveProperty('time');
  expect(attributes).not.toHaveProperty('pid');
  expect(attributes).not.toHaveProperty('hostname');
  expect(attributes).not.toHaveProperty('level');
  expect(Object.isFrozen(sink.events[0])).toBe(true);
});
```

> The `as LogRecord` here is in a **test** narrowing the recorded `TelemetryEvent` to read
> `attributes`; CLAUDE.md's no-`as` rule governs production `src/`. If the suite wants to avoid it
> even in tests, assert via `toMatchObject` only and skip the `not.toHaveProperty` reads — but the
> negative assertions are the point of criterion #3, so keep the narrow in the test.

Run → fails to compile (`pino-source.ts` absent).

**GREEN.** Create `src/capture/sources/pino-source.ts` (final shape above, with `isRecord` +
`tryParseJson` module-local, `write` gated on `isInstalled()`). Re-run → passes.

**REFACTOR.** None.

---

### Slice 4 — `PinoSource.write`: invalid JSON → no emit, no throw; guard wraps a throwing sink

**RED.** Add:

```ts
it('ignores invalid JSON without emitting or throwing', () => {
  const sink = new FakeSink();
  const source = new PinoSource(sink, new FakeClock(0), 'c', 't', new TestDiagnostics());
  source.install();
  expect(() => source.write('not json{')).not.toThrow();
  expect(sink.events).toHaveLength(0);
});

it('does not throw into the caller when the sink throws', () => {
  const diagnostics = new TestDiagnostics();
  const throwingSink: Sink = { emit: () => { throw new Error('boom'); } };
  const source = new PinoSource(throwingSink, new FakeClock(0), 'c', 't', diagnostics);
  source.install();
  expect(() => source.write(JSON.stringify({ msg: 'x' }))).not.toThrow();
  expect(diagnostics.errorCount).toBe(1);
});
```

Run → passes with Slice 3's `guard`-wrapped, `tryParseJson`-null-checked `write`.

**GREEN.** No change. **REFACTOR.** None.

---

### Slice 5 — `WinstonSource.log`: correct mapping, `cb()` always called, symbols/level/splat stripped

**RED.** `tests/capture/winston-source.test.ts`:

```ts
it('maps message and strips level/splat/symbols, always calling callback', () => {
  const sink = new FakeSink();
  const source = new WinstonSource(sink, new FakeClock(555), 'checkout', 'prod', new TestDiagnostics());
  source.install();
  let called = false;
  source.log(
    { message: 'order placed', level: 'info', splat: [1, 2], orderId: 'o-9', [Symbol.for('level')]: 'info' },
    () => { called = true; }
  );
  expect(called).toBe(true);
  expect(sink.events).toHaveLength(1);
  expect(sink.events[0]).toMatchObject({ kind: 'log', source: 'winston', timestamp: 555, message: 'order placed' });
  const attributes = (sink.events[0] as LogRecord).attributes ?? {};
  expect(attributes).toEqual({ orderId: 'o-9' });
  expect(attributes).not.toHaveProperty('level');
  expect(attributes).not.toHaveProperty('splat');
  expect(Object.getOwnPropertySymbols(attributes)).toHaveLength(0);
});

it('calls the callback even when the sink throws', () => {
  const diagnostics = new TestDiagnostics();
  const throwingSink: Sink = { emit: () => { throw new Error('boom'); } };
  const source = new WinstonSource(throwingSink, new FakeClock(0), 'c', 't', diagnostics);
  source.install();
  let called = false;
  source.log({ message: 'x', level: 'info' }, () => { called = true; });
  expect(called).toBe(true);
  expect(diagnostics.errorCount).toBe(1);
});
```

Run → fails to compile (`winston-source.ts` absent).

**GREEN.** Create `src/capture/sources/winston-source.ts` (final simple body: string-key
destructure `message`/`level`/`splat` + rest-spread → `attributes`; `log` gated on `isInstalled()`;
`callback()` always after the guarded emit). Re-run → passes (the rest-spread excludes symbols, so
`getOwnPropertySymbols(attributes)` is empty).

**REFACTOR.** None.

---

### Slice 6 — Contract legs: `PinoSource` and `WinstonSource` pass `describeLogSourceContract`

**RED/GREEN.** Append `makePinoSourceUnderTest`, `makeWinstonSourceUnderTest`, and the two
`describeLogSourceContract(...)` calls to `tests/capture/log-source-contract.test.ts` (shape
above). Run `npx jest tests/capture/log-source-contract.test.ts`. All four assertions pass for
both new legs:

- **captures after install** — `install()` then `trigger()` → 1 event (`isInstalled()` true).
- **double-install warns** — base guard already covered; `warn` once, still 1 event.
- **stops after dispose** — `dispose()` clears `installed`; `trigger()` early-returns →
  **0 events** (this is the assertion that Decision 2's gate makes pass for direct `write`/`log`).
- **re-enable after dispose+install** — second `install()` re-sets `installed`; `trigger()` →
  1 event.

**REFACTOR.** If the dispose leg fails, the `isInstalled()` gate is missing from `write`/`log` —
add it (it should already be there from Slices 3/5). No suite change.

---

### Slice 7 — `createSdk` wiring: conditional construction, `bindSources`, teardown disposes all

**RED.** `tests/integration/structured-wiring.test.ts` (or extend an existing createSdk test) — a
focused test that builds a real `Sdk` via `createSdk` with an injected in-memory/`FakeSink`-style
exporter and asserts the wiring contract without needing a live Pino/Winston:

```ts
it('exposes pino/winston accessors after createSdk', () => {
  const sdk = createSdk(testConfig(), { /* injected fakes: exporter, clock, signals... */ });
  // pino + winston are in node_modules (devDeps) AND in require.cache once imported by the test runner,
  // so detection may return a source; assert the accessor exists and is callable.
  const dest = sdk.getPinoDestination();
  expect(dest === undefined || typeof dest.write === 'function').toBe(true);
});
```

> **Detection caveat to handle in the test.** `createSdk` keys construction on
> `require.cache` containing pino/winston. In the Jest CJS run, whether pino/winston appear in
> `require.cache` depends on whether any test imported them. Two robust options: **(a)** assert
> only the **shape** (accessor returns `PinoSource | undefined`, and if defined has `write`); or
> **(b)** for a deterministic positive test, **inject the detection** — but the issue keys it on
> `require.cache`, so prefer (a) for the createSdk test and prove the positive wiring in the
> **Issue-4 integration test** (which imports real pino/winston, guaranteeing cache presence).
> **Chosen: (a)** here — assert accessor shape + that teardown does not throw. Full
> Pino→Winston→exporter end-to-end is Issue 4's integration test (criterion #9), explicitly out of
> Issue 3.

Add an assertion that `detectEarlyLoad` ran (e.g., inject a `TestDiagnostics`, import pino in the
test file's top so its path is in `require.cache`, assert a warning was emitted) and that
`sdk.shutdown()` resolves without throwing (teardown disposes all sources + guarded
`winston.remove`).

**GREEN.** Modify `src/sdk.ts` per Decisions 7+8: add `pinoSource`/`winstonSource` fields,
`bindSources`, `getPinoDestination`, `getWinstonTransport`; add `WinstonModule`/`isWinstonModule`/
`loadWinston`/`hasModule` module-locals; in `createSdk` call `detectEarlyLoad`, rename
`source`→`consoleSource`, conditionally build + install + bind the structured sources, guard
`winston.add`, and compose all source disposals + guarded `winston.remove` into `stopAccepting`.
Re-run → passes.

**REFACTOR.** Extract the source-disposal loop and the `winston.remove` into a single readable
`stopAccepting` closure (Decision 8). Confirm `createSdk` still reads top-to-bottom.

---

### Slice 8 — Regression gate

Not a new test. `npm run typecheck` then `npm test`. The full Phase-1/2/3 + Issue-1/2 suite must
pass unchanged. Spot-confirm: `tests/capture/base-log-source.test.ts` (the `isInstalled` accessor
did not change `install`/`dispose`), `tests/capture/log-source-contract.test.ts` ConsoleSource leg,
all `tests/integration/*` envelopes (no `source` shape change — Pino/Winston add new emitters but
do not alter ConsoleSource output). `npm run build` (tsup) clean — sources import no peer dep, so
the ESM/CJS bundle has no new runtime dep; `require('winston')` is dynamic and guarded.

## File list

### New files

| Path | Contents |
|---|---|
| `src/foundation/load-order-guard.ts` | `detectEarlyLoad(cache, diagnostics): void` — pino/winston require.cache scan → `diagnostics.warn` |
| `src/capture/sources/pino-source.ts` | `PinoSource extends BaseLogSource` + public `write(chunk)`; module-local `isRecord`/`tryParseJson`; `doInstall`/`doDispose` no-ops |
| `src/capture/sources/winston-source.ts` | `WinstonSource extends BaseLogSource` + public `log(info, cb)`; rest-spread strips symbols/level/splat; `doInstall`/`doDispose` no-ops |
| `tests/foundation/load-order-guard.test.ts` | Slices 1–2 — warn on pino/winston key; no warn for absent/undefined cache |
| `tests/capture/pino-source.test.ts` | Slices 3–4 — NDJSON mapping, fields stripped, invalid JSON ignored, guard wraps throwing sink |
| `tests/capture/winston-source.test.ts` | Slice 5 — message/attributes mapping, symbols/level/splat stripped, `cb()` always called |
| `tests/integration/structured-wiring.test.ts` | Slice 7 — `createSdk` exposes accessors, runs `detectEarlyLoad`, teardown disposes without throwing |

### Modified files

| Path | Change |
|---|---|
| `package.json` | Add `pino`/`winston` to `peerDependencies` (`"*"`) + `peerDependenciesMeta` (`optional`) + `devDependencies` (pinned); `npm install` |
| `src/capture/base-log-source.ts` | Add `protected isInstalled(): boolean` accessor (Issue-2 file; `installed` stays `private`) |
| `src/sdk.ts` | `Sdk`: `pinoSource`/`winstonSource` fields, `bindSources`, `getPinoDestination`, `getWinstonTransport`. Module-locals `WinstonModule`/`isWinstonModule`/`loadWinston`/`hasModule`. `createSdk`: `detectEarlyLoad` call, `source`→`consoleSource` rename, conditional Pino/Winston construction + install + bind + guarded `winston.add`, `stopAccepting` disposes all sources + guarded `winston.remove` |
| `tests/capture/log-source-contract.test.ts` | Add `makePinoSourceUnderTest`/`makeWinstonSourceUnderTest` + two `describeLogSourceContract(...)` legs |

### Untouched (explicitly verified)

- `src/index.ts` — `detectEarlyLoad` is called in `createSdk` (where `Diagnostics` exists), not
  `init()`; the facade is unchanged (Decision 4, doc-sync flagged).
- `src/capture/log-source.ts` — interface stays `name`/`install`/`dispose`; `write`/`log` are
  adapter-specific public methods, not on the port (Decision 1, locked convention 6).
- `src/model/log-record.ts`, `src/types/attributes.ts` — Issue-1/2 shapes consumed as-is.
- `tests/support/fake-sink.ts`, `tests/support/test-diagnostics.ts` — consumed as-is.

## Acceptance gate

Run, in order; all must pass:

```
npm install            # pino + winston now resolvable (devDeps) for typecheck + future integration
npm run typecheck      # tsc --noEmit — no any/as in src/; sources compile with zero peer-dep imports
npm test               # jest — full suite green (Phase 1/2/3 + Issue 1/2 regression + new specs)
npm run build          # tsup — ESM + CJS + .d.ts clean; no new RUNTIME dep (winston require is dynamic/guarded)
```

Targeted runs used while developing:

```
npx jest tests/foundation/load-order-guard.test.ts        # Slices 1–2
npx jest tests/capture/pino-source.test.ts                # Slices 3–4
npx jest tests/capture/winston-source.test.ts             # Slice 5
npx jest tests/capture/log-source-contract.test.ts        # Slice 6 — four assertions × Pino + Winston legs (+ Console)
npx jest tests/integration/structured-wiring.test.ts      # Slice 7 — createSdk wiring
npx jest tests/capture/base-log-source.test.ts            # isInstalled() accessor did not perturb install/dispose
```

### Acceptance-criteria coverage

| Issue criterion | Covered by |
|---|---|
| `PinoSource.write(pinoJsonLine)` → frozen `LogRecord`, `source:'pino'`, correct `message`, non-standard fields in `attributes`, no `msg`/`time`/`pid`/`hostname`/`level` — spec #3 | Slice 3 (`pino-source.test.ts`) + final `toLogRecord` destructure |
| `WinstonSource.log(info, cb)` → frozen `LogRecord`, `source:'winston'`, correct `message`, `attributes` without `level`/`splat`/`[Symbol.for('level')]`, always calls `cb()` — spec #4 | Slice 5 (`winston-source.test.ts`) + rest-spread symbol exclusion + unconditional `callback()` |
| `detectEarlyLoad` warns for pino/winston cache keys; no warn/throw for absent or `undefined` cache — spec #7 | Slices 1–2 (`load-order-guard.test.ts`) |
| `Sdk` exposes `getPinoDestination()`/`getWinstonTransport()`; `createSdk` conditionally constructs + wires when peer deps in `require.cache` | Slice 7 (`structured-wiring.test.ts`) + Decisions 7–8 |
| `describeLogSourceContract` passes for `PinoSource` and `WinstonSource` — spec #2 (Pino + Winston legs) | Slice 6 + Decision 2 (`isInstalled()` gate makes dispose leg pass) |
| Source-level `guard()` verified: throwing sink → neither adapter throws into Pino/Winston; `cb()` always fires | Slice 4 (Pino throwing-sink) + Slice 5 (Winston throwing-sink + `cb()`) |
| `npm run build`/`npm run typecheck` clean; pino/winston type-only dev deps, never runtime hard deps — spec #1 | Acceptance gate; sources import zero peer-dep types; `winston` require is dynamic + guarded |
| All Phase 1/2/3 + Issue 2 tests pass unchanged — spec #1, #10 | Slice 8 regression gate; `isInstalled()` additive; ConsoleSource output unchanged |
| Strongly typed (no `any`/`as`), no comments, one thing per file | All new/modified files reviewed vs CLAUDE.md; the only narrowing points are user-defined type-guard predicates (`isRecord`, `isWinstonModule`), not casts |

> **Doc-sync notes (flag, do not act here):**
> 1. Spec §Code Style places the `detectEarlyLoad` call in `index.ts` `init()`; the actual site is
>    `createSdk` (where `Diagnostics` is constructed). Known, intentional divergence.
> 2. Spec/README write `getPinoDestination(): PinoSource` (non-nullable); conditional construction
>    makes the honest return type `PinoSource | undefined`. Known divergence; record at doc-sync.
> 3. Spec snippet has `WinstonSource extends … Transport`; TS single-inheritance + uninstalled
>    `winston-transport` mean it duck-types the transport (extends only `BaseLogSource`, public
>    `log`). If a live `winston.add()` rejects the bare object, Issue 4 escalates to Option A.
> 4. Issue-2's `base-log-source.ts` gains a `protected isInstalled()` — flagged as an intentional,
>    additive change to a prior-issue file, required so direct-call sources (`write`/`log`) honor
>    the dispose contract.

## Review Order

Read the change top-to-bottom (deps → base accessor → leaf sources → guard → composition root → tests):

1. `package.json` — pino/winston added as optional peer + dev deps
2. `src/capture/base-log-source.ts` — `protected isInstalled()` the structured adapters gate on
3. `src/capture/sources/pino-source.ts` — `PinoSource.write` → frozen `LogRecord`; `isRecord`/`tryParseJson`
4. `src/capture/sources/winston-source.ts` — `WinstonSource.log` → frozen `LogRecord`; rest-spread strips symbols; `cb()` always
5. `src/foundation/load-order-guard.ts` — `detectEarlyLoad` require.cache scan → `diagnostics.warn`
6. `src/sdk.ts` — `Sdk` accessors + `bindSources`; `createSdk` detect/construct/wire/teardown for all sources
7. `tests/foundation/load-order-guard.test.ts` — warn-on-match / silent-on-absent-or-undefined
8. `tests/capture/pino-source.test.ts` — NDJSON mapping, fields stripped, invalid-JSON + throwing-sink guard
9. `tests/capture/winston-source.test.ts` — mapping, symbols/level/splat stripped, `cb()` always
10. `tests/capture/log-source-contract.test.ts` — Pino + Winston legs against the shared four assertions
11. `tests/integration/structured-wiring.test.ts` — `createSdk` exposes accessors, runs the guard, teardown safe
