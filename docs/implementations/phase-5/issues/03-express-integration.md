# Issue 3 — Integration port + ExpressIntegration + E2E test

**Type:** AFK · **Slice of** `docs/implementations/phase-5/specs/phase-5-request-context.md`

## What to build

The `Integration` port, the `ExpressIntegration` adapter, a shared span-context generator,
a contract test suite for `Integration`, and the E2E test that proves the headline demo.

**`Integration` port** (`src/integrations/integration.ts`):

```ts
import { Sdk } from '../sdk';

export interface Integration {
  readonly name: string;
  setup(sdk: Sdk): void;
  teardown(): void;
}
```

**`createRequestSpanContext` helper** (`src/integrations/request-span-context.ts`):

A pure function that generates a W3C-compliant `SpanContext` from injected `Randomness`:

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

`randomness.bytes(16)` → 32 lowercase hex chars (W3C traceId).
`randomness.bytes(8)` → 16 lowercase hex chars (W3C spanId).

**`ExpressIntegration`** (`src/integrations/express/express-integration.ts`):

- Implements `Integration`.
- Constructor: `(private readonly randomness: Randomness)` — `Randomness` is injected at
  construction time (DI principle 3); not threaded through `setup()`.
- `readonly name = 'express'`.
- `setup(sdk: Sdk): void` — stores the sdk reference.
- `teardown(): void` — clears the sdk reference.
- `middleware(): RequestHandler` — returns an Express `RequestHandler` that:
  1. Calls `createRequestSpanContext(this.randomness)` to generate a fresh `SpanContext`.
  2. Wraps: `const ctx = trace.setSpanContext(context.active(), spanCtx)`.
  3. Calls `context.with(ctx, next)` — runs the rest of the handler chain with the new
     context active (AsyncLocalStorage propagates it through async continuations).
  - Entire body wrapped in `guard()` so SDK errors never throw into Express.
- `errorHandler(): ErrorRequestHandler` — returns an Express `ErrorRequestHandler` that:
  1. Calls `this.sdk?.captureException(err)`.
  2. Always calls `next(err)` — even if `captureException` throws (wrapped in `guard()`).
  - The host's error handling chain is never broken.

**`src/integrations/express/index.ts`** — subpath entry `@pentastack/sdk/express`:

```ts
export { ExpressIntegration } from './express-integration';
```

**`package.json` additions:**

- `peerDependencies`: `"express": ">=4.0.0"` (optional peer; user already has it).
- `devDependencies`: `"express"`, `"@types/express"`, `"supertest"`, `"@types/supertest"`.

**`tsup.config.ts` addition:**

- Add `'src/integrations/express/index.ts'` as an entry point.

**Contract suite** (`tests/integrations/integration-contract.test.ts`):

`describeIntegrationContract(name, factory)` — shared assertions for every `Integration`
implementation. Runs against `ExpressIntegration` in this issue; Issue 4 adds
`NestIntegration`. Contract assertions:
- After `setup(sdk)`, the integration's `name` is non-empty.
- Calling `teardown()` then `setup(sdk)` again works without error.
- `teardown()` before `setup()` does not throw.

**`ExpressIntegration` unit tests** (`tests/integrations/express-integration.test.ts`):

- `middleware()` opens OTel context: call `context.active()` inside `next`, assert
  `trace.getSpanContext(context.active())` returns a valid span context with non-zero traceId
  and spanId.
- `middleware()` calls `next()` exactly once.
- `errorHandler()` calls `sdk.captureException(err)` with the thrown error.
- `errorHandler()` calls `next(err)` even when `captureException` throws.
- Both handlers are wrapped by `guard()` — a throwing SDK does not surface to Express.

**E2E test** (`tests/integration/request-context.test.ts`):

A real Express app wired with `ExpressIntegration`:

```
GET / → logger.info('hello') → throw new Error('boom')
```

Assertions:
- Exactly one `LogRecord` and one `ErrorEvent` reach the in-memory exporter.
- `log.context.traceId === error.context.traceId`.
- Both `traceId` values are 32-char lowercase hex strings matching `/^[0-9a-f]{32}$/`.
- Neither traceId is all zeros (`/^0{32}$/` must not match).

Uses `supertest` for in-process HTTP (no open ports, no external network).

## Acceptance criteria

- [ ] `src/integrations/integration.ts` exports `Integration` interface with `name`, `setup`,
  `teardown`.
- [ ] `src/integrations/request-span-context.ts` exports `createRequestSpanContext(randomness)`;
  the generated `SpanContext.traceId` is 32 hex chars, `spanId` is 16 hex chars.
- [ ] `ExpressIntegration.middleware()` opens an OTel context with a valid span context so
  `ContextAccessor.getSpanContext()` returns non-null inside the handler — asserted by
  `express-integration.test.ts`.
- [ ] `ExpressIntegration.errorHandler()` calls `sdk.captureException(err)` and always calls
  `next(err)` — asserted by `express-integration.test.ts`.
- [ ] `describeIntegrationContract` passes for `ExpressIntegration` — asserted by
  `integration-contract.test.ts`.
- [ ] E2E: `log.context.traceId === error.context.traceId` and both match
  `/^[a-f0-9]{32}$/` — asserted by `request-context.test.ts`.
- [ ] `@pentastack/sdk/express` subpath resolves and re-exports `ExpressIntegration`.
- [ ] `npm run build` and `npm run typecheck` are clean (including the new entry point).
- [ ] All Phase 1-4 tests pass unchanged.
- [ ] Strongly typed (no `any`, no `as`), no comments, one thing per file.

## Blocked by

Issue 2 — ContextEnricher + Pipeline wiring (enricher must be active for events to carry
`traceId`; `ContextAccessor` must be in `createSdk` for the E2E to work end-to-end).
