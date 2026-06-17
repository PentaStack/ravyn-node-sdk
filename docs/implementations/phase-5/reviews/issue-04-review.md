# Review: Issue 4 — NestIntegration + subpath exports

## Verdict

**PASS WITH FIXES**

The wiring, typing, build, export map, and test coverage are clean and the contract
suite runs against `NestIntegration`. One real defect: the exception filter's re-throw
does **not** restore NestJS default error handling — it bypasses it. The spec's stated
behavior is not achieved. Everything else is minor or nitpick.

Mechanical checks all green: `npm run typecheck` clean, `npm run build` emits both
`express` and `nestjs` subpaths (ESM+CJS+dts), full suite `190 passed / 48 suites`.

## Findings

### Critical (must fix before Phase 5 is declared done)

**C1 — Exception filter re-throw bypasses NestJS default handling; spec intent unmet.**
`src/integrations/nestjs/pentastack-exception-filter.ts:6-13`

The filter is `@Catch()` (no args) and registered globally via `APP_FILTER`. Its
`catch()` re-throws (`throw exception;`, line 12). The spec (`04-nest-integration.md:28-31`,
acceptance `:81-82`) requires that "NestJS's default error handling still runs. The
exception is not swallowed."

Verified against installed source — re-throwing does the opposite of delegating:

- `node_modules/@nestjs/core/exceptions/exceptions-handler.js` — `next()` calls
  `invokeCustomFilters(...)` and **early-returns** when it returns truthy; only
  otherwise does it call `super.catch` (the default `BaseExceptionFilter`).
- `invokeCustomFilters` returns `!!filter`. For a global `@Catch()` filter,
  `selectExceptionFilterMetadata` (`node_modules/@nestjs/common/utils/select-exception-filter-metadata.util.js`)
  matches unconditionally because `@Catch()` stores an empty `exceptions` array
  (`catch.decorator.js`), so `!exceptionMetatypes.length` is `true`.

Net effect: the custom filter always matches, `next()` returns before `super.catch`,
and the re-thrown error escapes the filter's `func` call. The default handler never
runs — the error becomes an unhandled rejection in the router proxy and the HTTP
response is never written (request hangs). So the exception is effectively neither
handled by Nest nor turned into a response: the spec's "default handling still runs"
is unmet.

Express got the analogue right: `express-integration.ts:39` calls `next(err)`, which
correctly delegates to the next (default) error handler. The Nest equivalent of
`next(err)` is **not** `throw` — it is `super.catch(exception, host)`.

Recommended fix (the documented catch-everything recipe):

```ts
import { Catch } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import type { ArgumentsHost } from '@nestjs/common';

@Catch()
export class PentastackExceptionFilter extends BaseExceptionFilter {
  constructor(private readonly resolveSdk: () => Sdk | undefined) {
    super();
  }
  catch(exception: unknown, host: ArgumentsHost): void {
    guard(() => this.resolveSdk()?.captureException(exception));
    super.catch(exception, host);
  }
}
```

This keeps capture, restores Nest's standard response (HttpException → its status,
everything else → 500), and matches the spec. The current test asserting `.toThrow(err)`
(see M3) passes only because it tests the method in isolation — it does not exercise
what Nest does with the throw, so it gives false confidence here.

### Minor (fix now)

**M1 — `as` casts in tests violate CLAUDE.md "no `as`".**
`tests/integrations/nest-integration.test.ts:47` (`{} as ExecutionContext`), and
`:72`, `:84`, `:94`, `:99` (`{} as ArgumentsHost`). Test-only, but the zero-tolerance
rule (`CLAUDE.md`, "No `any`, no `as`") draws no test/src distinction. Provide minimal
typed stubs or a small typed helper.

**M2 — Context-propagation test only covers the synchronous subscribe path.**
`tests/integrations/nest-integration.test.ts:37-50`. The handler reads the span context
synchronously inside `subscribe`. The whole point of the `new Observable(sub =>
context.with(ctx, () => next.handle().subscribe(sub)))` shape
(`pentastack-interceptor.ts:18-20`) is to hold context across the async chain. The test
never crosses an `await`/microtask boundary, so it doesn't prove what it's meant to.
Adequate for the literal acceptance bullet, but add an async-handler case to actually
exercise propagation.

### Nitpicks (optional)

**N1 — Worker-leak warning ("A worker process has failed to exit gracefully").**
PRE-EXISTING — reproduced at HEAD before any Issue 4 change (38 suites / 151 tests still
warned). The `beforeAll(() => context.setGlobalContextManager(...))` in
`nest-integration.test.ts:32-34` is never reset, but it mirrors the existing
`express-integration.test.ts:27` and `context-accessor.test.ts:6` pattern and is not the
introduced cause. Not an Issue 4 defect — track separately if the suite is ever made
leak-clean.

**N2 — `_executionContext` / `_host` underscore-prefixed unused params.**
`pentastack-interceptor.ts:11`, `pentastack-exception-filter.ts:10`. Consistent with the
existing Express adapter's `_req`/`_res` convention; fine. Once C1 lands, `host` becomes
used and the underscore drops.

## Things deliberately NOT dinged (correct as-is)

- **`() => Sdk | undefined` getter instead of spec's `(private sdk: Sdk | undefined)`.**
  Required, not a deviation to fix. The filter is constructed in `NestIntegration`'s
  constructor (`nest-integration.ts:15`) before `setup()` runs, so a by-value capture
  would be frozen at `undefined` forever. The getter is the correct late-binding choice;
  the test at `:90-102` proves it (no-ops before setup, captures after). Spec doc should
  be amended to match, per CLAUDE.md "keep code and ARCHITECTURE in sync, propose doc
  changes first."
- **`useValue` provider registration** (`pentastack.module.ts:12-13`). Not just
  acceptable — necessary. Class-token registration would make Nest try to instantiate
  `PentastackInterceptor`/`PentastackExceptionFilter`, which need `Randomness` and the
  sdk getter Nest cannot supply, and would drag in `emitDecoratorMetadata`. `useValue`
  with the integration-built instances is the right call.
- **`@Catch()` with no args** correctly selects all exceptions (verified above). Correct
  for a catch-all filter — the bug is the `throw`, not the decorator.
- **Naming.** `PentastackInterceptor`, `PentastackExceptionFilter`, `PentastackModule`
  are NestJS framework role names (NestInterceptor / ExceptionFilter / Module), not GoF
  pattern suffixes. Not a CLAUDE.md naming violation.
- **One-thing-per-file.** Interceptor, filter, integration, module, and barrel are each
  in their own file. Clean. `NestIntegration` owning both interceptor and filter
  instances is cohesive (single integration surface), not a multi-responsibility smell.
- **`forRoot()` minimality** (`pentastack.module.ts:8-16`). Nine lines, no speculative
  options bag, no `forRootAsync`, no extra providers/exports. Appropriately lazy. Good.
- **Peer deps / exports / tsup / decorators config.** All present and correct (see table).

## Acceptance criteria check

| Criterion | Status | Notes |
| --- | --- | --- |
| `NestIntegration` implements `Integration` (`name`/`setup`/`teardown`) + passes `describeIntegrationContract` | PASS | `nest-integration.ts:7-32`; contract invoked at `nest-integration.test.ts:111-113`, 3 contract cases green |
| `PentastackInterceptor` opens OTel context; `ContextAccessor.getSpanContext()` non-null inside observable | PASS | `pentastack-interceptor.ts:11-21`; asserted `nest-integration.test.ts:37-50` (sync path only — see M2) |
| `PentastackExceptionFilter.catch` calls `sdk.captureException` and does not swallow | PARTIAL / FAIL | Capture: PASS (`:11`, test `:67-75`). "Does not swallow": it throws, but that throw bypasses Nest default handling and hangs the response — spec intent unmet. See **C1** |
| `PentastackModule.forRoot(integration)` returns valid `DynamicModule` with `APP_INTERCEPTOR` + `APP_FILTER` | PASS | `pentastack.module.ts:8-16`; asserted `nest-integration.test.ts:116-133` |
| `@pentastack/sdk/nestjs` subpath resolves and re-exports `NestIntegration` + `PentastackModule` | PASS | `package.json:21-25`; `src/integrations/nestjs/index.ts:1-2`; built dts confirms both exports |
| NestJS peer deps (`@nestjs/common`, `@nestjs/core`, `reflect-metadata`) in `peerDependencies`; packages in `devDependencies` | PASS | `package.json:38-47` (+ `rxjs`, all marked optional `:48-73`); devDeps `:74-92` |
| `tsup.config.ts` includes both `express/index.ts` and `nestjs/index.ts` entries | PASS | `tsup.config.ts:4` |
| `npm run build` and `npm run typecheck` clean (both subpaths) | PASS | typecheck clean; build emits nestjs ESM+CJS+dts |
| All Phase 1-4 tests pass unchanged | PASS | full suite 190/190 green |
| Strongly typed (no `any`, no `as`), no comments, one thing per file | PARTIAL | src clean; tests use `as` casts (**M1**) |
