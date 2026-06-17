# Issue 4 — NestIntegration + subpath exports

**Type:** AFK · **Slice of** `docs/implementations/phase-5/specs/phase-5-request-context.md`

## What to build

The NestJS adapter behind the `Integration` port, a NestJS module for clean registration,
and the `@pentastack/sdk/nestjs` subpath export. The contract suite from Issue 3 runs against
`NestIntegration` here.

**`PentastackInterceptor`** (internal, lives in `nest-integration.ts` or its own file):

- Implements NestJS `NestInterceptor`.
- Constructor: `(private readonly randomness: Randomness)` — takes `Randomness` for span
  context generation.
- `intercept(context: ExecutionContext, next: CallHandler): Observable<unknown>`:
  1. Calls `createRequestSpanContext(this.randomness)`.
  2. Wraps: `const ctx = trace.setSpanContext(otelContext.active(), spanCtx)`.
  3. Returns the observable wrapped in `otelContext.with(ctx, () => next.handle())` so the
     async chain inherits the span context.

**`PentastackExceptionFilter`** (internal):

- Implements NestJS `ExceptionFilter`.
- Constructor: `(private sdk: Sdk | undefined)`.
- `catch(exception: unknown, host: ArgumentsHost): void`:
  1. Calls `this.sdk?.captureException(exception)` (wrapped in `guard()`).
  2. Re-throws the exception (or calls `host.switchToHttp().getResponse().status(500).send()`
     for HTTP context) so NestJS's default error handling still runs. The exception is not
     swallowed.

**`NestIntegration`** (`src/integrations/nestjs/nest-integration.ts`):

- Implements `Integration`.
- Constructor: `(private readonly randomness: Randomness)`.
- `readonly name = 'nestjs'`.
- `setup(sdk: Sdk): void` — stores sdk; exposes it to the exception filter.
- `teardown(): void` — clears sdk reference.
- `getInterceptor(): PentastackInterceptor` — returns the interceptor (for use in
  `PentastackModule`).
- `getExceptionFilter(): PentastackExceptionFilter` — returns the exception filter.

**`PentastackModule`** (`src/integrations/nestjs/pentastack.module.ts`):

- A NestJS `@Module({})` that uses `APP_INTERCEPTOR` and `APP_FILTER` providers to register
  `PentastackInterceptor` and `PentastackExceptionFilter` globally.
- `static forRoot(integration: NestIntegration): DynamicModule` — factory method that wires
  the interceptor and filter using the provided integration instance.

**`src/integrations/nestjs/index.ts`** — subpath entry `@pentastack/sdk/nestjs`:

```ts
export { NestIntegration } from './nest-integration';
export { PentastackModule } from './pentastack.module';
```

**`package.json` additions:**

- `peerDependencies`: `"@nestjs/common": ">=10.0.0"`, `"@nestjs/core": ">=10.0.0"`,
  `"reflect-metadata": ">=0.1.0"` (NestJS decorators require it).
- `devDependencies`: the NestJS packages for tests.

**`tsup.config.ts` addition:**

- Add `'src/integrations/nestjs/index.ts'` as an entry point.

**NestIntegration unit tests** (`tests/integrations/nest-integration.test.ts`):

- `PentastackInterceptor.intercept` opens OTel context: inside the observable, `ContextAccessor`
  returns a non-null span context.
- `PentastackExceptionFilter.catch` calls `sdk.captureException(exception)`.
- `PentastackExceptionFilter.catch` does not swallow the exception (re-throws or responds).
- `NestIntegration` passes `describeIntegrationContract` — run the same helper from Issue 3.

## Acceptance criteria

- [ ] `NestIntegration` implements `Integration` (`name`, `setup`, `teardown`) and passes
  `describeIntegrationContract` — asserted by `integration-contract.test.ts`.
- [ ] `PentastackInterceptor` opens an OTel context so `ContextAccessor.getSpanContext()`
  returns non-null inside the observable — asserted by `nest-integration.test.ts`.
- [ ] `PentastackExceptionFilter.catch` calls `sdk.captureException(exception)` and does not
  swallow the exception — asserted by `nest-integration.test.ts`.
- [ ] `PentastackModule.forRoot(integration)` returns a valid NestJS `DynamicModule` with
  `APP_INTERCEPTOR` and `APP_FILTER` providers.
- [ ] `@pentastack/sdk/nestjs` subpath resolves and re-exports `NestIntegration` and
  `PentastackModule`.
- [ ] NestJS peer dependencies (`@nestjs/common`, `@nestjs/core`, `reflect-metadata`) are in
  `peerDependencies`; NestJS packages are in `devDependencies` for tests.
- [ ] `tsup.config.ts` includes both `express/index.ts` and `nestjs/index.ts` entry points.
- [ ] `npm run build` and `npm run typecheck` are clean (including both subpath entry points).
- [ ] All Phase 1-4 tests pass unchanged.
- [ ] Strongly typed (no `any`, no `as`), no comments, one thing per file.

## Blocked by

Issue 3 — Integration port + ExpressIntegration + E2E test (`Integration` interface,
`createRequestSpanContext`, `describeIntegrationContract` helper).
