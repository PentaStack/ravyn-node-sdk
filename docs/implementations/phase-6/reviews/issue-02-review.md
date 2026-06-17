# Review: Issue 2 — Auto-instrumentation + W3C propagation + E2E

Self-review (ponytail + lazy-senior lens). Implemented directly, no background agents.

## Verdict

PASS

Gates: `npm run typecheck` clean · `npm test` 53 suites / 202 tests · `npm run build` clean.
Auto-instrumentation proven under plain `node` (CJS) — the demo emits a `GET /work` (server),
`request handler - /work` (express), `GET` (client) tree plus a log, **all sharing one traceId**.
W3C `traceparent` adoption verified (not assumed). The synthetic span context is removed from both
integrations (R1/R2), so `ContextAccessor` now reads only real spans — the ROADMAP Phase-6
"Done when" is met.

## The headline finding (R6): jest cannot auto-instrument

The Slice 0 spike returned 0 spans under jest and tsx; a plain-`node` CJS spike returned the full
3-span tree. Cause: OTel patches modules via `require-in-the-middle`; jest's module registry
bypasses the Node `require` hook, and tsx is ESM (CJS hook never fires). This is a loader boundary,
not a bug. Resolution split the proof on the right line:

- **jest proves correlation** (the SDK's job) via an explicit real tracer span — deterministic, no
  RITM. `traces.test.ts`.
- **a plain-`node` demo proves auto-instrumentation** (OTel's job). `scripts/trace-demo.cjs`.

This is the load-bearing decision of the issue and is documented in the plan's R6 + R4 sections.

## Findings

### [RESOLVED] R4 — `fetch` delivery is not self-instrumented

Empirically confirmed: outgoing `fetch()` under `HttpInstrumentation` produces no client span;
`http.request()` produces both. `HttpExporter` uses `fetch` (undici), so delivery POSTs are never
traced — no loop, no ignore-hook. The transient POST *server* span seen during verification was a
same-process-collector artifact, absent in the real separate-process deployment.

### [GOOD] Deletion over neutering (R1/R2)

`ExpressIntegration.middleware()`, `PentastackInterceptor`, and `createRequestSpanContext` were
**deleted**, not gated. `ExpressIntegration` keeps only `errorHandler` + lifecycle;
`NestIntegration`/`PentastackModule` keep only the exception filter. Less code, no dead
flexibility. `Randomness.bytes` was left untouched (still injected into `createSdk`; churning it
across the interface + two fakes for zero behavior change would be the opposite of lazy).

### [GOOD] No propagator wiring (R5)

`NodeTracerProvider.register()` already installs the W3C tracecontext+baggage composite by default
(verified in the installed v2.8.0). The explicit `setGlobalPropagator` from the spec snippet was
dropped — one fewer thing to maintain, SC6 still met.

### [MINOR / accepted] `traces.test.ts` does not exercise express/supertest

By R6 it cannot (jest can't auto-instrument), so it drives an explicit span instead. The express
path is still covered for *error correlation* by the migrated `request-context.test.ts`. The
"real HTTP span tree" assertion lives in the runnable demo. Conscious split, documented.

### [NITPICK] `request-context.test.ts` carries a test-local middleware

~5 lines of real-span middleware simulate what auto-instrumentation does server-side. Slightly
more than the old synthetic wiring, but it preserves the express error-path coverage without a
full rewrite — the smallest honest fix.

## Doc-sync notes (non-blocking)

- **ESM consumers need `node --import @opentelemetry/instrumentation/hook.mjs`** for
  auto-instrumentation to fire (CJS works out of the box). Real packaging constraint → Phase-9 README.
- **Spans still bypass the `Pipeline`** (carried from Issue 1) → `PiiRedactor` won't touch span
  attributes unless wired into the span path at Phase 8.
- **`SEMRESATTRS_*`** semantic-convention aliases remain deprecated → future cleanup to `ATTR_*`.

## Review Order

1. `package.json` — instrumentation deps + `trace-demo` script
2. `src/tracing/tracing-bridge.ts` — register/unregister instrumentation; no propagator
3. `src/integrations/express/express-integration.ts` — middleware removed
4. `src/integrations/nestjs/nest-integration.ts` + `pentastack.module.ts` — interceptor removed
5. (deleted) `pentastack-interceptor.ts`, `request-span-context.ts`
6. `scripts/trace-demo.cjs` — plain-node auto-instrumentation demo
7. `tests/integration/traces.test.ts` — correlation + W3C (jest)
8. `tests/integration/request-context.test.ts` — migrated to real spans
9. `tests/integrations/express-integration.test.ts`, `nest-integration.test.ts`, `integration-contract.test.ts`
10. `tests/tracing/tracing-bridge.test.ts` — instrumentation lifecycle case
