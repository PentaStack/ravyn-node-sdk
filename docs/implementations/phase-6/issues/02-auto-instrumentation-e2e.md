# Issue 2 — Auto-instrumentation + W3C propagation + E2E span tree

**Type:** AFK · **Slice of** `docs/implementations/phase-6/specs/phase-6-traces.md`

## What to build

Wire OTel auto-instrumentation (http, express) and W3C `traceparent` propagation into
`TracingBridge`, then prove the end-to-end span tree with a correlation test.

**New `npm` dependencies:**

- `@opentelemetry/instrumentation-http` — HTTP auto-instrumentation.
- `@opentelemetry/instrumentation-express` — Express auto-instrumentation.
- `@opentelemetry/instrumentation` — `registerInstrumentations` (re-exported by the above
  packages, but declared explicitly to avoid transitive dep surprise).

**`TracingBridge` extension (`src/tracing/tracing-bridge.ts`):**

- In `setup()`, after `this.provider.register()`, add:
  ```ts
  registerInstrumentations({
    instrumentations: [new HttpInstrumentation(), new ExpressInstrumentation()],
    tracerProvider: this.provider,
  });
  ```
- W3C propagation: before `this.provider.register()`, set the global propagator:
  ```ts
  propagation.setGlobalPropagator(
    new CompositePropagator({
      propagators: [new W3CTraceContextPropagator(), new W3CBaggagePropagator()],
    })
  );
  ```
  This ensures incoming `traceparent` / `tracestate` headers are extracted and outgoing
  requests carry them.

**Sample-app update (`sample-app/index.ts`):**

- Import and construct `TracingBridge`; call `tracingBridge.setup()` after `init()`.
- Add a `/health` route that makes an outbound HTTP call (or simulates a DB query) so the
  sample app demonstrates a multi-hop span tree at the collector.

**E2E test (`tests/integration/traces.test.ts`):**

- Build `Sdk` with a `MemoryExporter` (a fake `Exporter` that records all `Envelope`
  objects); wire `TracingBridge` with `SimpleSpanProcessor` in test mode (so spans are
  exported synchronously, avoiding `forceFlush` complexity). Alternatively call
  `provider.forceFlush()` before assertions.
- Wire `ExpressIntegration` middleware; add a route that calls `logger.info('hi')`.
- Fire `GET /` via `supertest`.
- Assertions:
  - At least one `SpanRecord` with `kind === 'span'` in captured envelopes.
  - `spanRecord.context.traceId === logRecord.context.traceId` (non-empty, 32-char hex).
  - `spanRecord.startTime < spanRecord.endTime`.
  - `spanRecord.name` is non-empty string.
- W3C propagation test: fire a request with `traceparent` header containing a known
  `traceId`; assert the captured `SpanRecord.context.traceId` matches that `traceId`.

## Acceptance criteria

- [ ] `@opentelemetry/instrumentation-http` and `@opentelemetry/instrumentation-express`
  are in `dependencies`.
- [ ] After `TracingBridge.setup()`, HTTP requests to/from the app are auto-instrumented —
  spans appear in the exporter without any manual `startSpan` call.
- [ ] Incoming `traceparent` header is honored: the root span adopts the `traceId` from
  the header — asserted by `traces.test.ts`.
- [ ] `traces.test.ts` confirms `spanRecord.context.traceId === logRecord.context.traceId`
  for a request that logs a line.
- [ ] `spanRecord.startTime < spanRecord.endTime` and `spanRecord.name` is non-empty.
- [ ] Sample-app runs without error with `TracingBridge` wired.
- [ ] `npm run build` and `npm run typecheck` are clean.
- [ ] All Phase 1-5 tests pass unchanged.
- [ ] Strongly typed (no `any`, no `as`), no comments, one thing per file.

## Blocked by

Issue 1 (`TracingBridge` + `OtelSpanExporter` must exist before instrumentations can be
registered against the provider).
