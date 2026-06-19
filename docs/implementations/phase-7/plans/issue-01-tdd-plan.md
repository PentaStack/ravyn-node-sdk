# TDD Plan — Phase 7 Issue 1

`MetricRecord` model + `OtelMetricExporter` + shared `hrTimeToMs` + metrics config.

Source: [`../issues/01-metric-record-otel-metric-exporter.md`](../issues/01-metric-record-otel-metric-exporter.md)
· Spec: [`../specs/phase-7-metrics.md`](../specs/phase-7-metrics.md)

Red → green → refactor. Each cycle names the failing test first, then the minimum code to
pass. Reuses existing idioms: `recordingDispatcher({ throwOnEnqueue })`
(`tests/support/recording-dispatcher.ts`), the `isSpanRecord`-style `event.kind` type guard,
and hand-built OTel fixtures in the `makeReadableSpan` style (`tests/support/make-readable-span.ts`).
Run after each cycle: `npx jest <path>`. Run `npm run typecheck` before commit.

## Cycle 0 — dependency (prep, no test)

- Add `@opentelemetry/sdk-metrics@^2.8.0` to `dependencies` (aligns with the existing OTel
  line). `npm install`, `npm run build` clean. Confirm these import:
  `PushMetricExporter`, `ResourceMetrics`, `DataPointType`, `GaugeMetricData`, `SumMetricData`,
  `DataPoint`.

## Cycle 1 — config passthrough

- **Red:** in `tests/config/resolve-config.test.ts`, add
  `it('passes metrics through when provided')` → `resolveConfig({ dsn, metrics: { intervalMs: 5000 } }).metrics` equals `{ intervalMs: 5000 }`; and
  `it('omits metrics when not provided')` → `resolveConfig({ dsn }).metrics` is `undefined`.
  Fails to compile (no `metrics` field).
- **Green:**
  - `src/config/metrics-options.ts` — new shared `MetricsOptions` (`{ intervalMs?: number }`).
  - `src/config/options.ts` and `src/config/config.ts` — add `metrics?: MetricsOptions`.
  - `src/config/resolve-config.ts` — add `...(options.metrics !== undefined && { metrics: options.metrics })`, mirroring the existing `sampling` line.
- **Note:** no default is applied here — the `?? 60_000` default lives in `MetricsBridge`
  (Issue 2). `resolveConfig` only passes through.

## Cycle 2 — `MetricRecord` model

- No standalone test — the model is a type, proven structurally by Cycle 4's exporter test
  (which asserts `kind`, `name`, `value`, `unit`, `attributes`, `timestamp` on the enqueued
  record through an `isMetricRecord` guard). `Kind` already includes `'metric'`, so
  `telemetry-event.ts` is untouched.
- **Green:** create `src/model/metric-record.ts`:
  ```ts
  export interface MetricRecord extends TelemetryEvent {
    kind: 'metric';
    name: string;
    unit?: string;
    value: number;
    attributes: Attributes;
  }
  ```
  Verify: `npm run typecheck` clean.

## Cycle 3 — hoist `hrTimeToMs` (pure refactor, existing tests are the net)

- **No new test.** `tests/tracing/otel-span-exporter.test.ts` already pins the conversion
  (`[1, 500_000_000] → 1500`, `[2, 0] → 2000`) and stays green through the move — a dedicated
  `hr-time-to-ms.test.ts` would just re-assert that, so skip it. Cycle 4a re-exercises the
  shared helper through the metric path anyway.
- **Refactor:**
  - Create `src/foundation/hr-time-to-ms.ts` exporting `hrTimeToMs([s, ns]: HrTime): number`
    (moved verbatim from the private fn in `otel-span-exporter.ts`).
  - `src/tracing/otel-span-exporter.ts` — delete the private copy, import the shared one.
- Run `npx jest tests/tracing/otel-span-exporter.test.ts` — must pass unchanged.

## Cycle 4 — `OtelMetricExporter` translation

**Fixture strategy (decide before writing code):** hand-build the fixture — **no live
`MeterProvider`**, keeping Issue 1 a pure translation slice. The catch is that
`scopeMetrics[].metrics` is the `MetricData` _union_ (discriminated by `dataPointType`), so a
generic `point.value` is `number | Histogram` and will **not** compile under the no-`as` rule.
Two consequences:

- **Fixture:** type each metric in `tests/support/make-resource-metrics.ts` as the concrete
  variant (`GaugeMetricData` / `SumMetricData`, whose `dataPoints` are `DataPoint<number>`),
  not the bare union — so the literal type-checks without `as`. Builder overrides:
  `scopeMetrics[].scope`, `metrics[].descriptor.{name,unit}`, `metrics[].dataPointType`,
  `metrics[].dataPoints[].{value,attributes,endTime}`. Add an
  `isMetricRecord(e): e is MetricRecord` guard in the test file.
- **Exporter:** constructor is `(dispatcher, config, diagnostics: Diagnostics)`. The walk
  narrows on `dataPointType` before reading `value`:
  ```ts
  for (const metric of scope.metrics) {
    if (
      metric.dataPointType === DataPointType.GAUGE ||
      metric.dataPointType === DataPointType.SUM
    ) {
      for (const point of metric.dataPoints) {
        this.dispatcher.enqueue(this.toMetricRecord(metric, point));
      }
    } else {
      this.diagnostics.warn(
        `dropping unsupported metric ${metric.descriptor.name} (${DataPointType[metric.dataPointType]})`
      );
    }
  }
  ```
  `toMetricRecord(metric: GaugeMetricData | SumMetricData, point: DataPoint<number>)` — value is
  `number`, no cast. Histogram/exponential-histogram fall to the `else` and are warned, not
  enqueued (§11: visible, never silent — so `Diagnostics` is injected here, not in Issue 2).

Tests in `tests/metrics/otel-metric-exporter.test.ts`, using `recordingDispatcher()` — four
cases (collapsed from the sibling `OtelSpanExporter`'s shape; SUCCESS/frozen/lifecycle ride on
the asserts below rather than getting their own `it`s):

- **4a — fields + fan-out + SUCCESS + frozen.** One scope, two gauge instruments; the first
  has two data points with different attribute sets (`endTime: [1, 500_000_000]`, values 42 /
  7), the second one point. Assert: 3 enqueues; each record `kind === 'metric'` with correct
  `name`/`value`/`unit`/`attributes` and `timestamp === 1500` on the first; `callbacks` equal
  `[ExportResultCode.SUCCESS]`; `Object.isFrozen(record)` and `Object.isFrozen(record.context)`.
  - **Green:** the narrowed walk above; `toMetricRecord` reads `metric.descriptor.name`,
    `point.value`, `hrTimeToMs(point.endTime)`, `point.attributes`; freezes record + context.
- **4b — unit omitted when `''`; context omits trace fields.** Descriptor `unit: ''` → no
  `unit` key (`'unit' in record` false). With a `release`-bearing config, `record.context` has
  `service`/`environment`/`release` and **no** `traceId`/`spanId`; with release-less config, no
  `release` key. **Green:** spread `...(unit !== '' && { unit })` and the
  `...(release !== undefined && { release })` `EventContext`, no trace fields.
- **4c — sums enqueued; histograms warned not silently dropped.** A `SumMetricData`
  instrument → enqueued (covers the `SUM` branch). A `HistogramMetricData` instrument in the
  same scope → not enqueued, but a capturing `Diagnostics` (`new Diagnostics(true, push, [])`)
  records a warning naming the instrument. Guards both the `SUM` path and the "never silent"
  drop as behaviour, not prose.
- **4d — FAILED, never rethrows.** `recordingDispatcher({ throwOnEnqueue: true })`; wrap
  `export(...)` in `expect(...).not.toThrow()`; assert codes `[ExportResultCode.FAILED]`.
  **Green:** try/catch around the walk, `FAILED` in catch.
- **Lifecycle:** one tiny `it` — `await exporter.forceFlush()` / `await exporter.shutdown()`
  resolve and leave `enqueued` empty. **Green:** both `return Promise.resolve()`.
- **Refactor:** confirm `toMetricRecord` mirrors `OtelSpanExporter.toSpanRecord`; types resolve
  with no `any`/`as`.

## Exit (Issue 1 acceptance)

- `npx jest tests/config tests/metrics tests/tracing/otel-span-exporter.test.ts` green.
- `npm test` green (no Phase 1-6 regressions), `npm run build` + `npm run typecheck` clean.
- Strongly typed, no comments, one thing per file.
- Issue 2 (`MetricsBridge` + gauges + E2E) unblocked.
