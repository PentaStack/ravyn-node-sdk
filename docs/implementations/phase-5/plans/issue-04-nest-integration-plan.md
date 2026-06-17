# Plan: Issue 4 — `NestIntegration` + `PentastackModule` + `@pentastack/sdk/nestjs` subpath

> Slice of [`../specs/phase-5-request-context.md`](../specs/phase-5-request-context.md).
> Issue: [`../issues/04-nest-integration.md`](../issues/04-nest-integration.md).
> Locked conventions: [`../issues/README.md`](../issues/README.md). Contract:
> [`../../../ARCHITECTURE.md`](../../../ARCHITECTURE.md) §8 (`Integration` port), §12 (tracing),
> §18 (testing). Builds on Issue 3
> ([`./issue-03-express-integration-plan.md`](./issue-03-express-integration-plan.md)) which shipped
> the `Integration` port, `ExpressIntegration`, `createRequestSpanContext`, and
> `describeIntegrationContract`.

## Context

### What Issues 1-3 shipped (consumed here, already committed)

- `src/integrations/integration.ts` — the `Integration` port. **The exact shape Issue 4 implements:**

  ```ts
  import { Sdk } from '../sdk';

  export interface Integration {
    readonly name: string;
    setup(sdk: Sdk): void;
    teardown(): void;
  }
  ```

- `src/integrations/request-span-context.ts` — `createRequestSpanContext(randomness)`, the one place
  trace/span IDs are generated. **Verbatim:**

  ```ts
  import { SpanContext, TraceFlags } from '@opentelemetry/api';
  import { Randomness } from '../foundation/randomness';

  export function createRequestSpanContext(randomness: Randomness): SpanContext {
    return {
      traceId: randomness.bytes(16).toString('hex'),
      spanId: randomness.bytes(8).toString('hex'),
      traceFlags: TraceFlags.SAMPLED,
    };
  }
  ```

- `src/integrations/express/express-integration.ts` — **the reference implementation to mirror.**
  Note the **guarded** span-context open (fall back to the unwrapped continuation if randomness
  faults) and the guarded `captureException`:

  ```ts
  middleware(): RequestHandler {
    return (_req, _res, next): void => {
      const ctx = guard(() =>
        trace.setSpanContext(context.active(), createRequestSpanContext(this.randomness))
      );
      if (ctx === undefined) { next(); return; }
      context.with(ctx, next);
    };
  }
  errorHandler(): ErrorRequestHandler {
    return (err, _req, _res, next): void => {
      guard(() => this.sdk?.captureException(err));
      next(err);
    };
  }
  ```

  `ExpressIntegration` ctor is `(private readonly randomness: Randomness)`; `setup(sdk)` stores
  `this.sdk`; `teardown()` clears it; `readonly name = 'express'`.

- `src/foundation/randomness.ts` — `interface Randomness { next(): number; bytes(count: number): Buffer }`.

- `src/foundation/guard.ts` — `guard<T>(work: () => T, onFault?: (error: unknown) => void): T | undefined`.

- `src/sdk.ts` — `Sdk implements Sink` (the `Sink`); exposes `captureException(error: unknown): void`
  (guarded internally). `createSdk` already registers `AsyncLocalStorageContextManager` once, builds
  the `ContextEnricher`-first pipeline, and is **not** modified by this issue (integrations are wired
  by the user, locked convention 4).

- `src/integrations/express/index.ts` — `export { ExpressIntegration } from './express-integration';`
  (the subpath barrel pattern Issue 4 mirrors for nestjs).

- `tests/integrations/integration-contract.test.ts` — **the shared contract suite to reuse.** Exports
  `describeIntegrationContract(name: string, factory: () => Integration): void` with three assertions:

  ```ts
  // it('exposes a non-empty name after setup(sdk)')      — setup(realSdk); expect name.length > 0
  // it('can setup again after teardown without throwing') — setup; teardown; expect(() => setup).not.toThrow
  // it('teardown() before setup() does not throw')        — expect(() => teardown()).not.toThrow
  ```

  It builds a `realSdk()` from `createSdk(resolveConfig({ dsn: 'https://k@i.io/1' }), { fakes... })`
  and tears all of them down in `afterAll`. The `ExpressIntegration` leg at the file tail is:
  `describeIntegrationContract('ExpressIntegration', () => new ExpressIntegration(new FixedRandomness(1)));`

- `tests/support/fixed-randomness.ts` — `FixedRandomness implements Randomness`
  (`bytes(count) => Buffer.alloc(count, value)`); the deterministic randomness for unit tests.

### Toolchain facts that shape this plan (verified from disk)

- **`@nestjs/common`, `@nestjs/core`, `reflect-metadata`, and `rxjs` are NOT installed.**
  `node_modules/` has none of them; `package.json` lists no NestJS/rxjs entries. **Slice 0 must add
  them and `npm install`** — without `rxjs`, `import { Observable } from 'rxjs'` (a **value** import,
  see Decision 1) fails to resolve; without `@nestjs/common`, the `NestInterceptor`/`ExceptionFilter`/
  `@Catch`/`@Module` symbols do not resolve and `npm run typecheck` is red.
- **`tsconfig.json` has NO `experimentalDecorators`** (`target: ES2022`, `module: ESNext`,
  `moduleResolution: Bundler`, `strict`, `noUncheckedIndexedAccess`, `esModuleInterop`,
  `skipLibCheck`, `noEmit`, `include: ["src","tests"]`). NestJS uses **legacy** decorators
  (`@Module`, `@Catch`); under TS 5.x the default is the TC39 standard decorators, which behave
  differently. **Slice 0 must add `"experimentalDecorators": true`** to `tsconfig.json`. See Decision 2.
- **`jest.config.cjs` overrides the tsconfig inline** in the ts-jest transform
  (`tsconfig: { module: 'CommonJS', moduleResolution: 'node', esModuleInterop: true,
  isolatedModules: true, noEmit: false }`). This inline object does **not** inherit
  `experimentalDecorators` from the root tsconfig reliably — **Slice 0 must add
  `experimentalDecorators: true` to the inline object too**, plus `setupFiles: ['reflect-metadata']`
  so `Reflect.defineMetadata` exists at class-definition time. See Decision 2.
- `package.json` has `"type": "module"`, `"sideEffects": false`. tsup ships `src/` only via the
  entry list in `tsup.config.ts` (`['src/index.ts', 'src/integrations/express/index.ts']`); the
  `exports` map already has `"."` and `"./express"`.
- `@opentelemetry/api` and `@opentelemetry/context-async-hooks` are already regular `dependencies`.

### The three structural tensions this issue must resolve up front

1. **Observable context propagation.** `CallHandler.handle()` returns `Observable<unknown>`. The span
   context must be active when the route handler actually **runs** (at subscribe time), not merely
   when the interceptor builds the observable. The issue offers two shapes — `new Observable(...)`
   wrap vs rxjs `defer(...)`. They are **not** equivalent; one is correct, one silently fails AC #2.
   See Decision 1.
2. **The exception filter's `sdk` reference is captured before `setup(sdk)` runs.** `forRoot()` builds
   the filter at module-definition time, which is **before** `createSdk` calls `integration.setup(sdk)`.
   A filter constructed with a snapshot `Sdk | undefined` captures `undefined` forever and
   `captureException` silently no-ops. The filter must read the integration's **live** sdk. See
   Decision 3.
3. **The decorator toolchain.** NestJS classes need `experimentalDecorators` + a `reflect-metadata`
   polyfill at definition time; the build (esbuild/tsup) and the test runner (ts-jest) treat
   `emitDecoratorMetadata` differently. Registering instances via `useValue` (not DI-constructed)
   keeps the decorator surface minimal and avoids the divergence. See Decision 2.

## What ships and doesn't

**Ships:** `NestIntegration` (the `Integration` adapter), `PentastackInterceptor`,
`PentastackExceptionFilter`, `PentastackModule.forRoot(integration)`, the `@pentastack/sdk/nestjs`
subpath barrel, the `tsup`/`package.json`/`tsconfig`/`jest.config` wiring, and unit + contract tests.

**Does not ship (out of scope, deferred):**

- **No NestJS e2e test.** The Phase-5 headline e2e (`tests/integration/request-context.test.ts`) is
  Express-only (spec §Testing Strategy). Nest is unit-tested by driving `intercept()`/`catch()`
  directly with mocked `ExecutionContext`/`CallHandler`/`ArgumentsHost`.
- **No real Nest app / `Test.createTestingModule`.** `forRoot()` is asserted as a plain `DynamicModule`
  value object — `module`, `providers` array shape — not by booting Nest.
- **No `createSdk` change.** Integrations are wired explicitly by the user (locked convention 4); the
  composition root is untouched.
- **No real-response delegation from the filter** (`extends BaseExceptionFilter` + `super.catch`) —
  see Decision 4; out of scope, flagged as a doc-sync limitation.

## Key design decisions

### 1. `PentastackInterceptor.intercept` wraps `next.handle()` in `new Observable(...)` — NOT `defer`

**Chosen:** subscribe to the inner observable **inside** the `context.with(...)` callback, mirroring
how `ExpressIntegration` triggers the Express chain synchronously inside `context.with(ctx, next)`:

```ts
intercept(_executionContext: ExecutionContext, next: CallHandler): Observable<unknown> {
  const ctx = guard(() =>
    trace.setSpanContext(context.active(), createRequestSpanContext(this.randomness))
  );
  if (ctx === undefined) {
    return next.handle();
  }
  return new Observable<unknown>((subscriber) => {
    context.with(ctx, () => next.handle().subscribe(subscriber));
  });
}
```

The route handler's synchronous entry runs **under** the active ALS context (because `.subscribe`
fires inside `context.with`), and every async continuation inside the handler inherits it — the
correlation mechanism. The guard fallback (`return next.handle()`) matches `ExpressIntegration`'s
"still proceed when randomness faults" posture: an SDK fault degrades the SDK, never breaks the
request (design principle 1).

**Rejected — `defer(() => context.with(otelCtx, () => next.handle()))`:** subtly wrong. `defer`'s
factory runs `context.with(...)`, which **synchronously** calls `next.handle()` (which only *builds*
the inner observable) and then **restores** (pops) the context before `defer` subscribes. The Nest
route handler therefore executes **after** the context has already been popped — it sees no active
span, and AC #2 (`ContextAccessor.getSpanContext()` non-null inside the observable) **fails**. The
issue offers `defer` as the "simpler" option; it is the trap. Reject it.

**The test must discriminate the two.** A `CallHandler` mock that reads the context synchronously
before returning (`{ handle: () => of(read()) }`) would pass for **both** shapes — a weak test. The
mock must read the span context at **subscribe** time:

```ts
const handler: CallHandler = {
  handle: () =>
    new Observable((subscriber) => {
      captured = new ContextAccessor().getSpanContext();
      subscriber.complete();
    }),
};
```

This is the acceptance gate for AC #2 and the discriminator against the `defer` bug.

### 2. Decorator toolchain (Slice 0) + `useValue` registration → minimal decorator surface

NestJS decorators (`@Module`, `@Catch`) require `experimentalDecorators` and a `reflect-metadata`
polyfill at class-definition time. Slice 0 wires all of it:

- **`tsconfig.json`**: add `"experimentalDecorators": true`. (Do **not** add `emitDecoratorMetadata`
  — see below.)
- **`jest.config.cjs`** inline ts-jest tsconfig: add `experimentalDecorators: true` **explicitly**
  (the inline object does not reliably inherit from root), and add
  `setupFiles: ['reflect-metadata']` so `Reflect.defineMetadata` exists before any decorated class
  is imported.
- **Do NOT add `import 'reflect-metadata'` to the nestjs barrel.** That is an import-time side effect
  (design principle 2 — importing the package must do nothing). The host Nest app already imports
  `reflect-metadata` at its entry; tests load it via `setupFiles`.

**`emitDecoratorMetadata` / esbuild caveat — drives a registration decision.** tsup/esbuild honors
`experimentalDecorators` but **does not emit `emitDecoratorMetadata`**, while ts-jest/tsc do.
Anything that depends on emitted constructor-param metadata (i.e. Nest **constructing** the
interceptor/filter via its DI container) would pass tests yet break in the built package. Avoid the
hazard entirely: register **pre-constructed instances** via `useValue`, so Nest never instantiates
the interceptor/filter through DI and never reads param metadata.

**Consequence — minimal decorator surface:**

- `PentastackInterceptor` — **no decorator** (registered as a `useValue` instance; it implements
  `NestInterceptor` structurally).
- `PentastackExceptionFilter` — only `@Catch()` (a bare catch-all; required so Nest treats it as a
  filter). No constructor DI.
- `PentastackModule` — only `@Module({})`.

So `experimentalDecorators: true` + the `reflect-metadata` polyfill are needed; `emitDecoratorMetadata`
at runtime is **not**. This keeps the build and the test runner in agreement.

**Rejected — `useClass` / DI-constructed providers:** would make Nest instantiate the filter/interceptor
via its container, requiring emitted param metadata that esbuild drops → "passes tests, breaks build."
`useValue` with stable instances is the correct, divergence-free choice and also lets the integration
own the single instance whose live `sdk` the filter reads (Decision 3).

### 3. `NestIntegration` owns single interceptor/filter instances; the filter reads the live `sdk`

**The capture-order problem.** `PentastackModule.forRoot(integration)` calls
`integration.getInterceptor()` / `getExceptionFilter()` at **module-definition time** — which the
user does **before** `createSdk` calls `integration.setup(sdk)`. A filter built with a snapshot
`Sdk | undefined` would capture `undefined` and never recover.

**Chosen:** the filter holds a back-reference to the `NestIntegration` and reads its **current** sdk
through a getter, so whatever `setup(sdk)` stores is visible by the time a request faults:

```ts
export class NestIntegration implements Integration {
  readonly name = 'nestjs';
  private sdk: Sdk | undefined;
  private readonly interceptor: PentastackInterceptor;
  private readonly exceptionFilter: PentastackExceptionFilter;

  constructor(private readonly randomness: Randomness) {
    this.interceptor = new PentastackInterceptor(this.randomness);
    this.exceptionFilter = new PentastackExceptionFilter(() => this.sdk);
  }

  setup(sdk: Sdk): void { this.sdk = sdk; }
  teardown(): void { this.sdk = undefined; }
  getInterceptor(): PentastackInterceptor { return this.interceptor; }
  getExceptionFilter(): PentastackExceptionFilter { return this.exceptionFilter; }
}
```

The filter's ctor takes `private readonly resolveSdk: () => Sdk | undefined` and calls it in
`catch()` — so it sees the live reference, and `teardown()` correctly makes it no-op again. Instances
are constructed **once** in the integration ctor (stable, matching the `useValue` registration).

**Deliberate divergence from the issue's literal ctor.** The issue writes
`PentastackExceptionFilter` with `constructor(private sdk: Sdk | undefined)`. A snapshot is wrong for
the reasons above; the filter takes a `() => Sdk | undefined` getter instead. Flagged as a doc-sync
note, mirroring the reference plan's divergence flags.

### 4. `PentastackExceptionFilter.catch` captures then re-throws (scope-minimal; gap flagged)

**Chosen** (follows the issue text exactly):

```ts
@Catch()
export class PentastackExceptionFilter implements ExceptionFilter {
  constructor(private readonly resolveSdk: () => Sdk | undefined) {}

  catch(exception: unknown, _host: ArgumentsHost): void {
    guard(() => this.resolveSdk()?.captureException(exception));
    throw exception;
  }
}
```

`guard(...)` ensures an SDK fault never throws into Nest (design principle 1); the original
`exception` is re-thrown so it is **not swallowed** — which is exactly what AC #3 asserts.

**Flagged gap (doc-sync, not acted on here).** The issue claims `throw exception` "lets NestJS's
default error handling continue." That is a misconception: a **sole** catch-all `@Catch()` filter that
re-throws does **not** re-enter Nest's built-in `BaseExceptionFilter` — there is no chain behind it,
so the exception escapes the HTTP layer rather than producing a default error response. The *correct*
real-app delegation is `extends BaseExceptionFilter` + `super.catch(exception, host)` after capture.
**But** this issue's tests are unit-level (no Nest e2e; the Phase-5 e2e is Express-only) and
`throw exception` fully satisfies "calls `captureException` and does not swallow." So follow the
issue's `throw exception` to keep scope minimal, and record the real-response-delegation gap as an
explicit limitation to revisit when a Nest e2e or production Nest consumer lands. Do not present
re-throw as clean delegation.

### 5. File splitting — one thing per file (CLAUDE.md)

Each class is substantial and single-responsibility, so each gets its own file:

- `PentastackInterceptor` → `src/integrations/nestjs/pentastack-interceptor.ts`
- `PentastackExceptionFilter` → `src/integrations/nestjs/pentastack-exception-filter.ts`
- `NestIntegration` → `src/integrations/nestjs/nest-integration.ts`
- `PentastackModule` → `src/integrations/nestjs/pentastack.module.ts`
- subpath barrel → `src/integrations/nestjs/index.ts`

**Rejected — interceptor/filter co-located in `nest-integration.ts`:** the issue allows it, but both
are non-trivial behavioral units; co-locating three classes violates "one thing per file." Separate
files keep each self-descriptive.

### 6. `rxjs` is a value-import runtime dep → optional peerDependency + devDependency

`PentastackInterceptor` imports `Observable` as a **value** (it constructs `new Observable(...)`), so
`rxjs` is a genuine runtime dependency of the `@pentastack/sdk/nestjs` subpath, not type-only. Add it
honestly to **both** `peerDependencies` (optional) and `devDependencies`:

```jsonc
"peerDependencies": {
  "@nestjs/common": ">=10.0.0",
  "@nestjs/core": ">=10.0.0",
  "reflect-metadata": ">=0.1.0",
  "rxjs": ">=7.0.0"
},
"peerDependenciesMeta": {
  "@nestjs/common": { "optional": true },
  "@nestjs/core": { "optional": true },
  "reflect-metadata": { "optional": true },
  "rxjs": { "optional": true }
},
"devDependencies": {
  "@nestjs/common": "^10.0.0",
  "@nestjs/core": "^10.0.0",
  "reflect-metadata": "^0.2.0",
  "rxjs": "^7.0.0"
}
```

NestJS pulls `rxjs` and `reflect-metadata` transitively, but declaring them explicitly is the
optional-peer-dep promise: a host using `@pentastack/sdk/nestjs` already has Nest (hence rxjs +
reflect-metadata); a host not using it pulls none of these. `@nestjs/core` is needed for the
`APP_INTERCEPTOR`/`APP_FILTER` tokens (Decision 7).

### 7. `PentastackModule.forRoot(integration)` returns a `DynamicModule` registering both via `useValue`

```ts
@Module({})
export class PentastackModule {
  static forRoot(integration: NestIntegration): DynamicModule {
    return {
      module: PentastackModule,
      providers: [
        { provide: APP_INTERCEPTOR, useValue: integration.getInterceptor() },
        { provide: APP_FILTER, useValue: integration.getExceptionFilter() },
      ],
    };
  }
}
```

`APP_INTERCEPTOR` and `APP_FILTER` are the `@nestjs/core` tokens that register a provider **globally**
(every route). `useValue` supplies the integration's stable instances (Decision 2/3), so Nest never
DI-constructs them and the filter keeps its live-sdk getter. The returned object is a plain
`DynamicModule` value object — directly assertable in unit tests without booting Nest.

## Exact typed interfaces / signatures (final shapes)

### `src/integrations/nestjs/pentastack-interceptor.ts` (NEW)

```ts
import { context, trace } from '@opentelemetry/api';
import type { CallHandler, ExecutionContext, NestInterceptor } from '@nestjs/common';
import { Observable } from 'rxjs';
import { guard } from '../../foundation/guard';
import { Randomness } from '../../foundation/randomness';
import { createRequestSpanContext } from '../request-span-context';

export class PentastackInterceptor implements NestInterceptor {
  constructor(private readonly randomness: Randomness) {}

  intercept(_executionContext: ExecutionContext, next: CallHandler): Observable<unknown> {
    const ctx = guard(() =>
      trace.setSpanContext(context.active(), createRequestSpanContext(this.randomness))
    );
    if (ctx === undefined) {
      return next.handle();
    }
    return new Observable<unknown>((subscriber) => {
      context.with(ctx, () => next.handle().subscribe(subscriber));
    });
  }
}
```

### `src/integrations/nestjs/pentastack-exception-filter.ts` (NEW)

```ts
import { Catch } from '@nestjs/common';
import type { ArgumentsHost, ExceptionFilter } from '@nestjs/common';
import { guard } from '../../foundation/guard';
import { Sdk } from '../../sdk';

@Catch()
export class PentastackExceptionFilter implements ExceptionFilter {
  constructor(private readonly resolveSdk: () => Sdk | undefined) {}

  catch(exception: unknown, _host: ArgumentsHost): void {
    guard(() => this.resolveSdk()?.captureException(exception));
    throw exception;
  }
}
```

> `@Catch()` (no argument) is the catch-all form — the filter sees every exception. It is the only
> decorator on the class; no constructor DI, no emitted param metadata.

### `src/integrations/nestjs/nest-integration.ts` (NEW)

```ts
import { Randomness } from '../../foundation/randomness';
import { Sdk } from '../../sdk';
import { Integration } from '../integration';
import { PentastackExceptionFilter } from './pentastack-exception-filter';
import { PentastackInterceptor } from './pentastack-interceptor';

export class NestIntegration implements Integration {
  readonly name = 'nestjs';
  private sdk: Sdk | undefined;
  private readonly interceptor: PentastackInterceptor;
  private readonly exceptionFilter: PentastackExceptionFilter;

  constructor(private readonly randomness: Randomness) {
    this.interceptor = new PentastackInterceptor(this.randomness);
    this.exceptionFilter = new PentastackExceptionFilter(() => this.sdk);
  }

  setup(sdk: Sdk): void {
    this.sdk = sdk;
  }

  teardown(): void {
    this.sdk = undefined;
  }

  getInterceptor(): PentastackInterceptor {
    return this.interceptor;
  }

  getExceptionFilter(): PentastackExceptionFilter {
    return this.exceptionFilter;
  }
}
```

### `src/integrations/nestjs/pentastack.module.ts` (NEW)

```ts
import { Module } from '@nestjs/common';
import type { DynamicModule } from '@nestjs/common';
import { APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';
import { NestIntegration } from './nest-integration';

@Module({})
export class PentastackModule {
  static forRoot(integration: NestIntegration): DynamicModule {
    return {
      module: PentastackModule,
      providers: [
        { provide: APP_INTERCEPTOR, useValue: integration.getInterceptor() },
        { provide: APP_FILTER, useValue: integration.getExceptionFilter() },
      ],
    };
  }
}
```

### `src/integrations/nestjs/index.ts` (NEW — subpath barrel)

```ts
export { NestIntegration } from './nest-integration';
export { PentastackModule } from './pentastack.module';
```

### `tsconfig.json` (MODIFIED — add `experimentalDecorators`)

```jsonc
"compilerOptions": {
  // ...existing...
  "experimentalDecorators": true
}
```

### `jest.config.cjs` (MODIFIED — decorators + reflect-metadata polyfill)

```js
module.exports = {
  testEnvironment: 'node',
  roots: ['<rootDir>/tests'],
  testMatch: ['**/*.test.ts'],
  moduleFileExtensions: ['ts', 'js', 'json'],
  setupFiles: ['reflect-metadata'],
  transform: {
    '^.+\\.ts$': [
      'ts-jest',
      {
        tsconfig: {
          module: 'CommonJS',
          moduleResolution: 'node',
          esModuleInterop: true,
          isolatedModules: true,
          noEmit: false,
          experimentalDecorators: true,
        },
      },
    ],
  },
};
```

### `tsup.config.ts` (MODIFIED — add nestjs entry)

```ts
entry: ['src/index.ts', 'src/integrations/express/index.ts', 'src/integrations/nestjs/index.ts'],
```

### `package.json` (MODIFIED — peer + dev deps + exports)

Add the nestjs subpath to `exports` (mirroring `./express`):

```jsonc
"./nestjs": {
  "types": "./dist/integrations/nestjs/index.d.ts",
  "import": "./dist/integrations/nestjs/index.js",
  "require": "./dist/integrations/nestjs/index.cjs"
}
```

plus the `peerDependencies` / `peerDependenciesMeta` / `devDependencies` entries from Decision 6.

### `tests/integrations/nest-integration.test.ts` (NEW)

```ts
import { Observable, of } from 'rxjs';
import { context, trace } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import type { ArgumentsHost, CallHandler, ExecutionContext } from '@nestjs/common';
import { APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';
import { NestIntegration } from '../../src/integrations/nestjs/nest-integration';
import { PentastackModule } from '../../src/integrations/nestjs/pentastack.module';
import { ContextAccessor } from '../../src/tracing/context-accessor';
import { describeIntegrationContract } from './integration-contract.test';
import { FixedRandomness } from '../support/fixed-randomness';
import { createSdk, Sdk } from '../../src/sdk';
import { resolveConfig } from '../../src/config/resolve-config';
import { InMemoryExporter } from '../../src/delivery/in-memory-exporter';
import { FakeClock } from '../support/fake-clock';
import { FakeProcessSignals } from '../support/fake-process-signals';
import { FakeProcessErrors } from '../support/fake-process-errors';
import { FakeProcessExit } from '../support/fake-process-exit';
```

Mocks (test-only `as` tolerated per the reference plan): minimal `ExecutionContext` /
`ArgumentsHost` via `{} as ExecutionContext`; `CallHandler` is a real object (no `as`).

> **Accepted consequence of the cross-file import.** Importing `describeIntegrationContract` from
> `integration-contract.test.ts` re-evaluates that file when `nest-integration.test.ts` runs, so its
> tail `describe('ExpressIntegration', ...)` contract leg **runs a second time** (an extra
> `createSdk` per assertion). It passes (each tracked sdk is shut down in the suite's `afterAll`),
> but it is undocumented duplication and a potential Jest open-handle source. The issue text
> mandates the import approach, so keep it; the alternative (Phase-4 precedent) is to append the
> `NestIntegration` leg directly to `integration-contract.test.ts` and keep only interceptor/filter/
> module unit tests in `nest-integration.test.ts` — no cross-file import, no double-run. **Chosen:
> the issue-mandated import.** Verify at the regression gate (Slice 7) that `npm test` reports no
> open-handle warning; if it does, fall back to the append-to-contract-file form.

## TDD sequence (red → green → refactor; typecheck clean at every slice boundary)

> Determinism: `FixedRandomness`, `FakeClock`, `InMemoryExporter`, and the fake process ports only.
> No real network, no real timers, no real Nest app. Tests drive `intercept()`/`catch()` directly.
> `tests/integrations/nest-integration.test.ts` registers `AsyncLocalStorageContextManager` in
> `beforeAll` (it needs real context propagation, locked convention 2).

---

### Slice 0 — toolchain prework (enables every later slice to compile/run)

1. Edit `package.json`: add `@nestjs/common`, `@nestjs/core`, `reflect-metadata`, `rxjs` to
   `peerDependencies` (+ `peerDependenciesMeta.optional`) and to `devDependencies` (Decision 6). Run
   `npm install`. Confirm `node_modules/@nestjs/common`, `@nestjs/core`, `rxjs`, `reflect-metadata`
   resolve.
2. Edit `tsconfig.json`: add `"experimentalDecorators": true`.
3. Edit `jest.config.cjs`: add `setupFiles: ['reflect-metadata']` and `experimentalDecorators: true`
   to the inline ts-jest tsconfig.

**Verify:** `npm run typecheck` clean; `npm test` still green (the config additions are additive — no
existing decorated classes, no existing test relies on their absence). The `reflect-metadata` polyfill
loading globally is inert for non-decorator tests.

---

### Slice 1 — `PentastackInterceptor.intercept` opens an OTel context active at subscribe time

**RED.** `tests/integrations/nest-integration.test.ts`:

```ts
beforeAll(() => {
  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
});

describe('PentastackInterceptor', () => {
  it('opens a valid OTel span context active inside the handler observable', () => {
    const interceptor = new PentastackInterceptor(new FixedRandomness(1));
    let captured: { traceId: string; spanId: string } | undefined;
    const handler: CallHandler = {
      handle: () =>
        new Observable<unknown>((subscriber) => {
          captured = new ContextAccessor().getSpanContext();
          subscriber.complete();
        }),
    };
    interceptor.intercept({} as ExecutionContext, handler).subscribe();
    expect(captured?.traceId).toMatch(/^[a-f0-9]{32}$/);
    expect(captured?.spanId).toMatch(/^[a-f0-9]{16}$/);
  });
});
```

> The handler reads the context at **subscribe** time (Decision 1) — the discriminator that fails the
> `defer` shape and passes the `new Observable` wrap.

Run → fails to compile (`pentastack-interceptor.ts` absent).

**GREEN.** Create `src/integrations/nestjs/pentastack-interceptor.ts` (final shape). Re-run → passes.

**REFACTOR.** None.

---

### Slice 2 — `PentastackInterceptor.intercept` still proceeds when span-context generation faults

**RED.** Add:

```ts
it('still emits the handler value when randomness faults', () => {
  const throwingRandomness = new FixedRandomness(1);
  jest.spyOn(throwingRandomness, 'bytes').mockImplementation(() => {
    throw new Error('randomness fault');
  });
  const interceptor = new PentastackInterceptor(throwingRandomness);
  let emitted: unknown;
  interceptor.intercept({} as ExecutionContext, { handle: () => of('value') }).subscribe((v) => {
    emitted = v;
  });
  expect(emitted).toBe('value');
});
```

Run → passes with Slice 1's guard fallback (`return next.handle()`). If it throws, the guard is
missing.

**GREEN.** No change. **REFACTOR.** None.

---

### Slice 3 — `PentastackExceptionFilter.catch` captures via the live sdk and re-throws

**RED.** Add (filter built with a getter returning a spied real sdk):

```ts
function realSdk(): Sdk {
  return createSdk(resolveConfig({ dsn: 'https://k@i.io/1' }), {
    clock: new FakeClock(0),
    exporter: new InMemoryExporter(),
    randomness: new FixedRandomness(1),
    signals: new FakeProcessSignals(),
    processErrors: new FakeProcessErrors(),
    processExit: new FakeProcessExit(),
  });
}

describe('PentastackExceptionFilter', () => {
  it('forwards the exception to the live sdk and re-throws it', async () => {
    const sdk = realSdk();
    const spy = jest.spyOn(sdk, 'captureException');
    const filter = new PentastackExceptionFilter(() => sdk);
    const err = new Error('boom');
    expect(() => filter.catch(err, {} as ArgumentsHost)).toThrow(err);
    expect(spy).toHaveBeenCalledWith(err);
    await sdk.shutdown();
  });

  it('re-throws even when captureException throws', () => {
    const sdk = realSdk();
    jest.spyOn(sdk, 'captureException').mockImplementation(() => {
      throw new Error('sdk fault');
    });
    const filter = new PentastackExceptionFilter(() => sdk);
    const err = new Error('boom');
    expect(() => filter.catch(err, {} as ArgumentsHost)).toThrow(err);
  });
});
```

> The first test proves the live-sdk getter (Decision 3): the filter calls
> `this.resolveSdk()?.captureException`. The second proves the `guard` shields a faulting sdk while
> the original exception still propagates (Decision 4).

Run → fails to compile (`pentastack-exception-filter.ts` absent).

**GREEN.** Create `src/integrations/nestjs/pentastack-exception-filter.ts` (final shape). Re-run → passes.

**REFACTOR.** None.

---

### Slice 4 — `NestIntegration`: live-sdk wiring + stable instances + contract suite

**RED.** Add:

```ts
describe('NestIntegration — wiring', () => {
  it('exception filter no-ops before setup and captures via the live sdk after setup', () => {
    const integration = new NestIntegration(new FixedRandomness(1));
    const filter = integration.getExceptionFilter();
    const err = new Error('boom');
    expect(() => filter.catch(err, {} as ArgumentsHost)).toThrow(err);

    const sdk = realSdk();
    const spy = jest.spyOn(sdk, 'captureException');
    integration.setup(sdk);
    expect(() => filter.catch(err, {} as ArgumentsHost)).toThrow(err);
    expect(spy).toHaveBeenCalledWith(err);
  });

  it('returns the same interceptor and filter instances across calls', () => {
    const integration = new NestIntegration(new FixedRandomness(1));
    expect(integration.getInterceptor()).toBe(integration.getInterceptor());
    expect(integration.getExceptionFilter()).toBe(integration.getExceptionFilter());
  });
});

describe('NestIntegration', () => {
  describeIntegrationContract('NestIntegration', () => new NestIntegration(new FixedRandomness(1)));
});
```

> The first test proves the capture-order fix (Decision 3): the filter built at construction time
> sees the sdk that `setup()` stores later. `describeIntegrationContract` reuses the Issue-3 suite
> (imported from `integration-contract.test.ts`) — AC #1.

Run → fails to compile (`nest-integration.ts` absent).

**GREEN.** Create `src/integrations/nestjs/nest-integration.ts` (final shape). Re-run → passes; all
three contract assertions pass (`name === 'nestjs'`; setup-after-teardown; teardown-before-setup).

**REFACTOR.** None.

---

### Slice 5 — `PentastackModule.forRoot` returns a valid `DynamicModule`

**RED.** Add:

```ts
describe('PentastackModule', () => {
  it('forRoot returns a DynamicModule registering APP_INTERCEPTOR and APP_FILTER', () => {
    const integration = new NestIntegration(new FixedRandomness(1));
    const dynamicModule = PentastackModule.forRoot(integration);
    expect(dynamicModule.module).toBe(PentastackModule);
    const tokens = (dynamicModule.providers ?? []).map((p) => ('provide' in p ? p.provide : undefined));
    expect(tokens).toContain(APP_INTERCEPTOR);
    expect(tokens).toContain(APP_FILTER);
  });

  it('wires the integration interceptor and filter instances', () => {
    const integration = new NestIntegration(new FixedRandomness(1));
    const dynamicModule = PentastackModule.forRoot(integration);
    const values = (dynamicModule.providers ?? [])
      .filter((p) => 'useValue' in p)
      .map((p) => ('useValue' in p ? p.useValue : undefined));
    expect(values).toContain(integration.getInterceptor());
    expect(values).toContain(integration.getExceptionFilter());
  });
});
```

Run → fails to compile (`pentastack.module.ts` absent).

**GREEN.** Create `src/integrations/nestjs/pentastack.module.ts` (final shape). Re-run → passes.

**REFACTOR.** None.

---

### Slice 6 — subpath barrel + build wiring

1. Create `src/integrations/nestjs/index.ts` (re-exports `NestIntegration`, `PentastackModule`).
2. Edit `tsup.config.ts`: add `'src/integrations/nestjs/index.ts'` to `entry`.
3. Edit `package.json`: add the `"./nestjs"` `exports` entry.

**Verify:** `npm run typecheck` clean; `npm run build` (tsup) emits
`dist/integrations/nestjs/index.{js,cjs,d.ts}`. A focused resolution check (optional) imports
`NestIntegration`/`PentastackModule` from the built subpath in both ESM and CJS form.

---

### Slice 7 — Regression gate

Not a new test. `npm run typecheck` then `npm test`, then `npm run build`. The full Phase 1-4 + Phase-5
Issues 1-3 suite must pass unchanged — the only shared-file edits (`tsconfig.json`, `jest.config.cjs`,
`tsup.config.ts`, `package.json`) are additive and do not alter any existing class. Spot-confirm:
`tests/integrations/integration-contract.test.ts` (ExpressIntegration leg still green — the suite is
reused, not modified), `tests/integrations/express-integration.test.ts`, and the Phase-5 e2e
`tests/integration/request-context.test.ts`.

## File list

### New files

| Path | Contents |
|---|---|
| `src/integrations/nestjs/pentastack-interceptor.ts` | `PentastackInterceptor implements NestInterceptor` — guarded `createRequestSpanContext` → `new Observable` wrap subscribing inside `context.with` |
| `src/integrations/nestjs/pentastack-exception-filter.ts` | `@Catch() PentastackExceptionFilter implements ExceptionFilter` — guarded `resolveSdk()?.captureException` then `throw exception` |
| `src/integrations/nestjs/nest-integration.ts` | `NestIntegration implements Integration` — ctor `(randomness)`; owns one interceptor + one filter (filter reads live sdk via getter); `setup`/`teardown`/`getInterceptor`/`getExceptionFilter` |
| `src/integrations/nestjs/pentastack.module.ts` | `@Module({}) PentastackModule` + `static forRoot(integration): DynamicModule` registering `APP_INTERCEPTOR`/`APP_FILTER` via `useValue` |
| `src/integrations/nestjs/index.ts` | subpath `@pentastack/sdk/nestjs` — re-exports `NestIntegration`, `PentastackModule` |
| `tests/integrations/nest-integration.test.ts` | Slices 1-5 — interceptor subscribe-time context + fault fallback; filter live-sdk capture + re-throw; integration wiring + `describeIntegrationContract`; module `forRoot` shape |

### Modified files

| Path | Change |
|---|---|
| `package.json` | Add `@nestjs/common`/`@nestjs/core`/`reflect-metadata`/`rxjs` to `peerDependencies` + `peerDependenciesMeta` (optional) + `devDependencies`; add `"./nestjs"` to `exports`; `npm install` |
| `tsconfig.json` | Add `"experimentalDecorators": true` |
| `jest.config.cjs` | Add `setupFiles: ['reflect-metadata']` and `experimentalDecorators: true` to the inline ts-jest tsconfig |
| `tsup.config.ts` | Add `'src/integrations/nestjs/index.ts'` to `entry` |

### Untouched (explicitly verified)

- `src/sdk.ts` — `createSdk` is **not** modified; integrations are wired explicitly by the user
  (locked convention 4). `Sdk.captureException` is consumed as-is.
- `src/integrations/integration.ts` — the `Integration` port is implemented unchanged
  (`setup(sdk): void` stays; `Randomness` arrives via ctor — locked convention 3).
- `src/integrations/request-span-context.ts` — reused as-is (the one ID-generation site).
- `tests/integrations/integration-contract.test.ts` — `describeIntegrationContract` is **imported and
  reused**, not modified.
- `src/integrations/express/*` — Express adapter untouched (mirrored, not edited).

## Acceptance gate

Run, in order; all must pass:

```
npm install            # @nestjs/common, @nestjs/core, reflect-metadata, rxjs now resolvable
npm run typecheck      # tsc --noEmit — no any/as in src/; decorators compile with experimentalDecorators
npm test               # jest — full suite green (Phase 1-4 + Phase-5 Issues 1-3 regression + nest specs)
npm run build          # tsup — ESM + CJS + .d.ts for index + express + nestjs entries
```

Targeted runs used while developing:

```
npx jest tests/integrations/nest-integration.test.ts -t "PentastackInterceptor"      # Slices 1-2
npx jest tests/integrations/nest-integration.test.ts -t "PentastackExceptionFilter"  # Slice 3
npx jest tests/integrations/nest-integration.test.ts -t "NestIntegration"            # Slice 4 (+ contract)
npx jest tests/integrations/nest-integration.test.ts -t "PentastackModule"           # Slice 5
npx jest tests/integrations/integration-contract.test.ts                             # Express leg unchanged
```

### Acceptance-criteria coverage

| Issue criterion | Covered by |
|---|---|
| `NestIntegration` implements `Integration` (`name`, `setup`, `teardown`) and passes `describeIntegrationContract` | Slice 4 (`describeIntegrationContract('NestIntegration', ...)`) + `nest-integration.ts` |
| `PentastackInterceptor` opens an OTel context so `ContextAccessor.getSpanContext()` is non-null **inside the observable** | Slice 1 (subscribe-time read) + Decision 1 (`new Observable` wrap, not `defer`) |
| `PentastackExceptionFilter.catch` calls `sdk.captureException(exception)` and does not swallow the exception | Slice 3 (capture + re-throw; faulting-sdk re-throw) + Decision 4 |
| `PentastackModule.forRoot(integration)` returns a valid `DynamicModule` with `APP_INTERCEPTOR` + `APP_FILTER` providers | Slice 5 (`forRoot` token + `useValue` assertions) + Decision 7 |
| `@pentastack/sdk/nestjs` subpath resolves and re-exports `NestIntegration` + `PentastackModule` | Slice 6 (`index.ts` barrel + `package.json` `exports` + tsup entry) |
| NestJS peer deps (`@nestjs/common`, `@nestjs/core`, `reflect-metadata`) in `peerDependencies`; packages in `devDependencies` | Slice 0 + Decision 6 (rxjs added too — value import) |
| `tsup.config.ts` includes both `express/index.ts` and `nestjs/index.ts` entries | Slice 6 + `tsup.config.ts` edit |
| `npm run build` + `npm run typecheck` clean (both subpath entries) | Acceptance gate; `experimentalDecorators` Slice 0; `useValue` avoids `emitDecoratorMetadata` reliance |
| All Phase 1-4 tests pass unchanged | Slice 7 regression gate; all shared-file edits additive |
| Strongly typed (no `any`/`as` in `src/`), no comments, one thing per file | All new files reviewed vs CLAUDE.md; `src/` has zero `as`; only test mocks use `as` (tolerated per reference plan); each class in its own file (Decision 5) |

> **Doc-sync notes (flag, do not act here):**
> 1. The issue's `PentastackExceptionFilter` ctor is `(private sdk: Sdk | undefined)`. A snapshot
>    captures `undefined` because the filter is built (in `forRoot`) before `setup(sdk)` runs. The
>    filter takes `(private readonly resolveSdk: () => Sdk | undefined)` instead — live reference.
>    Known, intentional divergence.
> 2. The issue claims `throw exception` "lets NestJS's default error handling continue." A sole
>    catch-all `@Catch()` filter that re-throws does **not** re-enter Nest's `BaseExceptionFilter`
>    (no chain behind it); the exception escapes the HTTP layer. The correct real-app delegation is
>    `extends BaseExceptionFilter` + `super.catch(exception, host)`. Deferred (no Nest e2e in
>    Phase 5; `throw exception` satisfies the unit-level AC). Limitation to revisit when a Nest e2e
>    or production Nest consumer lands.
> 3. The issue's "new files" list omits the toolchain prework. `tsconfig.json`
>    (`experimentalDecorators`), `jest.config.cjs` (`setupFiles: ['reflect-metadata']` +
>    `experimentalDecorators`), and `rxjs` as an optional `peerDependency` (value import, not just
>    devDep) are added in Slice 0 / Decision 6. Record at doc-sync.
> 4. Spec §Project Structure shows `pentastack.module.ts` and `nest-integration.ts`; the interceptor
>    and filter get their own files per CLAUDE.md "one thing per file" (Decision 5). Known divergence.

## Review Order

Read the change top-to-bottom (toolchain → leaf classes → integration → module → barrel → build → tests):

1. `package.json` — @nestjs/common, @nestjs/core, reflect-metadata, rxjs as optional peer + dev deps; `"./nestjs"` export
2. `tsconfig.json` — `experimentalDecorators` for legacy Nest decorators
3. `jest.config.cjs` — `setupFiles: ['reflect-metadata']` + inline `experimentalDecorators`
4. `src/integrations/nestjs/pentastack-interceptor.ts` — guarded span-context open → `new Observable` wrap subscribing inside `context.with`
5. `src/integrations/nestjs/pentastack-exception-filter.ts` — `@Catch()` filter: guarded live-sdk capture, then `throw exception`
6. `src/integrations/nestjs/nest-integration.ts` — owns one interceptor + one filter (filter reads live sdk); `setup`/`teardown`/getters
7. `src/integrations/nestjs/pentastack.module.ts` — `forRoot` → `DynamicModule` registering `APP_INTERCEPTOR`/`APP_FILTER` via `useValue`
8. `src/integrations/nestjs/index.ts` — `@pentastack/sdk/nestjs` barrel
9. `tsup.config.ts` — nestjs entry point added
10. `tests/integrations/nest-integration.test.ts` — interceptor subscribe-time context + fault fallback; filter live-sdk capture + re-throw; integration wiring + contract suite; module `forRoot` shape
