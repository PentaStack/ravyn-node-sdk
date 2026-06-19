# Issue 1 — MetricRecord model + OtelMetricExporter + shared hrTimeToMs + metrics config

**Type:** AFK · **Slice of** `docs/implementations/phase-7/specs/phase-7-metrics.md`

## What to build

The translation tracer bullet: configuration flows through, the domain model gains a metric
data-point subtype, and the OTel adapter turns a `ResourceMetrics` into `MetricRecord`s on the
shared `Dispatcher`. No live `MeterProvider` yet — this slice is verifiable by feeding the
exporter a synthetic `ResourceMetrics`. The `hrTimeToMs` helper is hoisted out of the span
exporter so both signals share one implementation (CLAUDE.md: reuse over redeclaration).

**New `npm` dependency:**

- `@opentelemetry/sdk-metrics` (`^2.8.0`, aligned with the existing OTel line) — exports
  `MeterProvider`, `PeriodicExportingMetricReader`, `PushMetricExporter`, `ResourceMetrics`,
  `DataPointType` (only `PushMetricExporter` / `ResourceMetrics` are needed in this slice).

**`SdkConfig` / `SdkOptions` extension:**

- `src/config/metrics-options.ts` — new `MetricsOptions` interface (`{ intervalMs?: number }`),
  shared by both `SdkOptions` and `SdkConfig` (reuse over redeclaration — the shape is identical
  in both, unlike transport).
- `src/config/options.ts` and `src/config/config.ts` — add `metrics?: MetricsOptions`.
- `src/config/resolve-config.ts` — pass `metrics: options.metrics` through when present,
  parallel to `sampling`.

**`MetricRecord` model (`src/model/metric-record.ts`):**

- New `TelemetryEvent` subtype: `kind: 'metric'`, `name: string`, `unit?: string`,
  `value: number`, `attributes: Attributes`. `timestamp` maps to the data-point `endTime`.
- `context: EventContext` carries `service`/`environment`/`release` only — **no**
  `traceId`/`spanId` (metrics are not request-scoped).
- `src/model/telemetry-event.ts` is **unchanged** — `'metric'` is already in the `Kind` union.

**Shared `hrTimeToMs` (`src/foundation/hr-time-to-ms.ts`):**

- Hoist the private `hrTimeToMs([s, ns]: HrTime): number` currently inside
  `otel-span-exporter.ts` into its own foundation module.
- Update `src/tracing/otel-span-exporter.ts` to import it and drop the private copy — no
  behaviour change.

**`OtelMetricExporter` (`src/metrics/otel-metric-exporter.ts`):**

- Implements OTel's `PushMetricExporter`.
- Constructor: `(dispatcher: Dispatcher, config: SdkConfig, diagnostics: Diagnostics)` —
  `diagnostics` is needed to make dropped (unsupported) metrics visible, never silent (§11).
- `export(metrics, resultCallback)` walks `ResourceMetrics → scopeMetrics[] → metrics[]`,
  narrowing on `dataPointType` to the `number`-valued `GAUGE`/`SUM` variants → one
  `dispatcher.enqueue(record)` per data point; any other variant (histogram) is dropped with a
  `diagnostics.warn`. Then calls back `SUCCESS`. The whole body is wrapped in try/catch; any
  throw calls back `FAILED` and never rethrows into the OTel SDK.
- Each `MetricRecord` is built frozen: `name` from `metric.descriptor.name`, `unit` from
  `metric.descriptor.unit` (omitted when `''`), `value` from `point.value`, `attributes` from
  `point.attributes`, `timestamp` from `hrTimeToMs(point.endTime)`. Only `number`-valued
  (gauge/sum) data points are emitted this phase.
- `forceFlush()` and `shutdown()` resolve immediately — lifecycle is owned by `MetricsBridge`
  (Issue 2). No retry/queue logic — the `Dispatcher` owns it.

## Acceptance criteria

- [ ] `@opentelemetry/sdk-metrics` (`^2.8.0`) is in `dependencies`.
- [ ] `SdkConfig` and `SdkOptions` both reference the shared `MetricsOptions` type;
  `resolveConfig` passes `metrics` through when present.
- [ ] `MetricRecord` compiles as a `TelemetryEvent` with `kind: 'metric'`; all fields frozen;
  `context` omits `traceId`/`spanId`; `telemetry-event.ts` is unchanged.
- [ ] `hrTimeToMs` lives in `src/foundation/hr-time-to-ms.ts` and is imported by both
  `otel-span-exporter.ts` and `otel-metric-exporter.ts`; the existing
  `otel-span-exporter.test.ts` still passes.
- [ ] `OtelMetricExporter.export()` enqueues one `MetricRecord` per data point with correct
  `name`/`value`/`unit`/`attributes`/`timestamp`/`kind` — including multiple attribute sets on
  one instrument — asserted by `otel-metric-exporter.test.ts`.
- [ ] `export()` calls back `{ code: SUCCESS }` on success and `{ code: FAILED }` on a thrown
  translation, never rethrowing — asserted by `otel-metric-exporter.test.ts`.
- [ ] A histogram (non-`number`) instrument is dropped with a `diagnostics.warn`, not enqueued
  and not silent — asserted by `otel-metric-exporter.test.ts`.
- [ ] `forceFlush()` and `shutdown()` resolve without touching the `Dispatcher` — asserted by
  `otel-metric-exporter.test.ts`.
- [ ] `npm run build` and `npm run typecheck` are clean.
- [ ] All Phase 1-6 tests pass unchanged.
- [ ] Strongly typed (no `any`, no `as`), no comments, one thing per file.

## Blocked by

None - can start immediately.
