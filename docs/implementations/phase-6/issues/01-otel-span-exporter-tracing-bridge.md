# Issue 1 — SpanRecord model + OtelSpanExporter + TracingBridge + createSdk wiring

**Type:** AFK · **Slice of** `docs/implementations/phase-6/specs/phase-6-traces.md`

## What to build

Core tracing infrastructure: the domain model extension for span events, the OTel adapter
that feeds spans into the shared `Dispatcher`, and the bridge that owns the `NodeTracerProvider`
lifecycle. Auto-instrumentation and the E2E test land in Issue 2.

**New `npm` dependencies:**

- `@opentelemetry/sdk-trace-node` — `NodeTracerProvider`.
- `@opentelemetry/sdk-trace-base` — `BatchSpanProcessor`, `ReadableSpan`, `SpanExporter`,
  `TraceIdRatioBasedSampler`.
- `@opentelemetry/resources` — `Resource`.
- `@opentelemetry/semantic-conventions` — `SEMRESATTRS_SERVICE_NAME`,
  `SEMRESATTRS_DEPLOYMENT_ENVIRONMENT`, `SEMRESATTRS_SERVICE_VERSION`.

**`SdkConfig` / `SdkOptions` extension:**

- `src/config/options.ts` — add `sampling?: { traces?: number }`.
- `src/config/config.ts` — add `sampling?: { traces?: number }`.
- `src/config/resolve-config.ts` — pass `sampling: options.sampling` through when present.

**`SpanRecord` model (`src/model/span-record.ts`):**

- New `TelemetryEvent` subtype with `kind: 'span'`, `name: string`, `parentSpanId?: string`,
  `startTime: number`, `endTime: number`, `duration: number`, `status: SpanStatus`,
  `attributes: Attributes`. `timestamp` maps to `startTime`.
- `SpanStatus` interface: `{ code: number; message?: string }` — colocated in same file.
- `src/model/telemetry-event.ts` — extend `Kind` union to include `'span'`.

**`OtelSpanExporter` (`src/tracing/otel-span-exporter.ts`):**

- Implements OTel's `SpanExporter` interface.
- Constructor: `(dispatcher: Dispatcher, config: SdkConfig, clock: Clock)`.
- `export(spans, resultCallback)` — translates each `ReadableSpan` to a frozen `SpanRecord`,
  wraps in a frozen `Envelope`, calls `Dispatcher.export(envelope)`. On rejection, calls
  `resultCallback({ code: ExportResultCode.FAILED })`. Never throws.
- `shutdown()` — `Promise.resolve()` (lifecycle owned by `TracingBridge`).
- `hrTime → ms` conversion: a private module-level function `hrTimeToMs([s, ns])`.
- `context` on each `SpanRecord`: always includes `traceId`, `spanId`, `service`,
  `environment`, and `release` (when present in config).

**`TracingBridge` (`src/tracing/tracing-bridge.ts`):**

- Constructor: `(dispatcher: Dispatcher, config: SdkConfig, clock: Clock)`.
- `setup()`:
  1. Build `Resource` with `SEMRESATTRS_SERVICE_NAME`, `SEMRESATTRS_DEPLOYMENT_ENVIRONMENT`,
     and `SEMRESATTRS_SERVICE_VERSION` (if `config.release` present).
  2. Create `NodeTracerProvider` with `resource` and `TraceIdRatioBasedSampler(ratio)` where
     `ratio = config.sampling?.traces ?? 1.0`.
  3. Add `BatchSpanProcessor(new OtelSpanExporter(dispatcher, config, clock))`.
  4. Call `this.provider.register()` to set it as the global OTel `TracerProvider`.
  5. **Do not register instrumentations here** — that is Issue 2.
- `teardown()` — calls `this.provider.shutdown()`.

**`createSdk` wiring (`src/sdk.ts`):**

- Construct `TracingBridge(dispatcher, config, clock)` after `AsyncLocalStorageContextManager`
  is registered and before sources are installed.
- Call `tracingBridge.setup()`.
- Register `() => tracingBridge.teardown()` in `Lifecycle` shutdown sequence.

## Acceptance criteria

- [ ] `@opentelemetry/sdk-trace-node`, `@opentelemetry/sdk-trace-base`,
  `@opentelemetry/resources`, `@opentelemetry/semantic-conventions` are in `dependencies`.
- [ ] `SdkConfig` and `SdkOptions` have `sampling?: { traces?: number }`;
  `resolveConfig` passes it through.
- [ ] `Kind` union includes `'span'`; `SpanRecord` compiles as a `TelemetryEvent`.
- [ ] `OtelSpanExporter.export()` translates `ReadableSpan[]` → `Envelope` with correct
  `traceId`, `spanId`, `name`, `duration`, `status` on each `SpanRecord` — asserted by
  `otel-span-exporter.test.ts`.
- [ ] `hrTimeToMs` converts OTel `HrTime` `[s, ns]` to milliseconds correctly — asserted
  by `otel-span-exporter.test.ts`.
- [ ] `OtelSpanExporter.export()` calls `resultCallback({ code: FAILED })` when
  `Dispatcher.export` rejects — asserted by `otel-span-exporter.test.ts`.
- [ ] After `TracingBridge.setup()`, `trace.getTracerProvider()` from `@opentelemetry/api`
  is no longer the default noop provider — asserted by `tracing-bridge.test.ts`.
- [ ] `TracingBridge.teardown()` calls `provider.shutdown()` — asserted by
  `tracing-bridge.test.ts`.
- [ ] Sampling ratio `0.0` → no spans exported; `1.0` → spans exported — asserted by
  `tracing-bridge.test.ts`.
- [ ] `npm run build` and `npm run typecheck` are clean.
- [ ] All Phase 1-5 tests pass unchanged.
- [ ] Strongly typed (no `any`, no `as`), no comments, one thing per file.

## Blocked by

None — can start immediately.
