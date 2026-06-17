# Phase 5 — Request Context + Framework Integrations · Issues

Vertical-slice tickets derived from
[`../specs/phase-5-request-context.md`](../specs/phase-5-request-context.md).
Contract: [`ARCHITECTURE.md`](../../../ARCHITECTURE.md) §10 · scope:
[`ROADMAP.md`](../../../ROADMAP.md) Phase 5. Builds on the Phase 4 log-capture layer.

Phase 5 correlates every log and error to the request that caused it: OTel Context API wiring
gives a shared `AsyncLocalStorage`-backed propagation mechanism; `ContextEnricher` (first real
`Processor`) stamps `traceId`/`spanId` onto events; `ExpressIntegration` and `NestIntegration`
open a synthetic span context per request; subpath exports keep framework code behind optional
entry points.

## Locked conventions (spec Open Questions, accepted recommendations)

1. **`ContextAccessor` uses `trace.getSpanContext(context.active())`** — not
   `trace.getActiveSpan()`. Reads both bare SpanContexts (Phase 5) and real Span objects
   (Phase 6+). `ARCHITECTURE.md` §12 noted for doc-sync update.
2. **Context manager test strategy** — unit tests that don't need real context propagation
   inject a fake `ContextAccessor`; tests that do need it register
   `AsyncLocalStorageContextManager` in `beforeAll`. No special guard in `createSdk`.
3. **`Randomness` injected into integrations via constructor** — `setup(sdk: Sdk): void`
   signature unchanged per `Integration` port contract; `Randomness` arrives at construction
   time (DI principle 3).
4. **Integrations wired explicitly by the user** — `createSdk` does not auto-detect Express
   or NestJS. User imports from `@pentastack/sdk/express`, constructs `ExpressIntegration`,
   and wires `app.use(integration.middleware())`.

## Issues (dependency order)

| #                                          | Title                                                                         | Type | Blocked by | Success criteria |
| ------------------------------------------ | ----------------------------------------------------------------------------- | ---- | ---------- | ---------------- |
| [1](./01-otel-context-foundation.md)       | OTel context foundation: deps, context manager, ContextAccessor, model ext.   | AFK  | —          | #2, #3           |
| [2](./02-context-enricher.md)              | ContextEnricher + Pipeline wiring                                             | AFK  | 1          | #4               |
| [3](./03-express-integration.md)           | Integration port + ExpressIntegration + E2E test                              | AFK  | 2          | #5, #6, #8, #10  |
| [4](./04-nest-integration.md)              | NestIntegration + subpath exports                                             | AFK  | 3          | #5, #7, #9, #10  |

```
1 · OTel context foundation
    (EventContext + SdkConfig + SdkOptions + Randomness.bytes + @opentelemetry/api +
     AsyncLocalStorageContextManager + ContextAccessor)
        ↓
2 · ContextEnricher + Pipeline wiring
    (first real Processor; createSdk now starts Pipeline with ContextEnricher)
        ↓
3 · Integration port + ExpressIntegration + E2E test
    (Integration interface, ExpressIntegration, request-span-context helper,
     subpath @pentastack/sdk/express, E2E: log + throw → same traceId)
        ↓
4 · NestIntegration + subpath exports
    (NestIntegration, PentastackModule, subpath @pentastack/sdk/nestjs,
     NestJS peerDependencies)
```

Success-criteria numbers refer to the spec's **Success Criteria** §. Criteria #1 (clean
build/typecheck) and #9 (no Phase 1-4 regressions) are cross-cutting acceptance criteria
baked into every issue, not separate tickets.
