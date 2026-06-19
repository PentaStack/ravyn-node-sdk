# Spec: Phase 7 — Metrics

> Status: **DRAFT — awaiting approval.** Companion to
> [`../../../ARCHITECTURE.md`](../../../ARCHITECTURE.md) §12 (the contract) and
> [`../../../ROADMAP.md`](../../../ROADMAP.md) Phase 7 (the scope). Builds directly on
> Phase 6 (`TracingBridge`, `OtelSpanExporter`, shared `Dispatcher`, `Lifecycle` teardown
> sequence, OTel resource attributes).

## Objective

Add the fourth and most independent signal — **metrics** — reusing the existing shared
`Dispatcher`. A `MeterProvider` with a `PeriodicExportingMetricReader` collects runtime
gauges (event-loop lag, CPU, memory) on an interval; `OtelMetricExporter` translates each
metric data point into a `MetricRecord` and enqueues it on the same `Dispatcher` that logs,
errors, and spans already use. After this phase **all four signals flow through one queue,
one retry policy, one circuit breaker, and one endpoint.**

The headline demo (ROADMAP "Done when"): event-loop lag / CPU / memory appear as periodic
series at the collector, arriving through the **same `InMemoryExporter`** as logs and spans
— proving the single shared delivery path.

**User:** SDK author (us), validating the fourth signal. **Success:** Phase 7 success
criteria below all pass.

### Divergence from Phase 6 (read this first)

The [OTel jest/tsx loader constraint](../../phase-6/plans/issue-02-auto-instrumentation-e2e.md)
that forced Phase 6's E2E into a plain-`node` demo **does not apply to Phase 7.** That
constraint is about _auto-instrumentation_ patching modules via `require-in-the-middle`.
Phase 7 ships **none**: `registerRuntimeMetrics` reads `process.cpuUsage()`, `process.memoryUsage()`,
and `perf_hooks.monitorEventLoopDelay()` directly inside observable-gauge callbacks;
`MeterProvider`, `PeriodicExportingMetricReader`, and `OtelMetricExporter` patch nothing.
Therefore gauges fire under jest, and the E2E lives **in jest**, driven by an explicit
`meterProvider.forceFlush()` (the metrics analogue of Phase 6's explicit span flush). No
plain-node demo split.

**In scope (ROADMAP Phase 7):**

- `MetricRecord` model (`src/model/metric-record.ts`) — new `TelemetryEvent` subtype for a
  single metric data point. One `MetricRecord` per data point (one instrument can carry
  several attribute sets). Fields: `kind: 'metric'`, `timestamp: number` (data-point
  `endTime`), `context: EventContext` (no `traceId`/`spanId` — metrics are not request-scoped),
  `name: string`, `unit?: string`, `value: number`, `attributes: Attributes`. The `Kind`
  union **already includes `'metric'`** — `telemetry-event.ts` needs no change.
- `OtelMetricExporter` (`src/metrics/otel-metric-exporter.ts`) — implements OTel's
  `PushMetricExporter`. `export(metrics, resultCallback)` walks
  `ResourceMetrics → scopeMetrics[] → metrics[] → dataPoints[]`, enqueues one `MetricRecord`
  per data point on the shared `Dispatcher`, and calls back `SUCCESS`/`FAILED` (try/catch,
  never throws into OTel) — **mirroring the live `OtelSpanExporter`** (`dispatcher.enqueue`
  per record, not `dispatcher.export().then(...)`). The walk narrows on `dataPointType` to the
  `number`-valued `GAUGE`/`SUM` variants; any other variant (histogram) is dropped with a
  `diagnostics.warn` (constructor takes `Diagnostics` for exactly this). `forceFlush()` and
  `shutdown()` resolve (lifecycle owned by `MetricsBridge`). No retry/queue logic — the
  `Dispatcher` owns it.
  Reuses the shared `hrTimeToMs` helper (see below), not a private copy.
- `hrTimeToMs` (`src/foundation/hr-time-to-ms.ts`) — hoisted from the private copy in
  `otel-span-exporter.ts` so both exporters share one implementation (CLAUDE.md: reuse over
  redeclaration). `OtelSpanExporter` is updated to import it; no behaviour change.
- `MetricsBridge` (`src/metrics/metrics-bridge.ts`) — owns the OTel `MeterProvider`
  lifecycle. Constructor takes `Dispatcher` and `SdkConfig` (parallel to `TracingBridge`).
  `setup()`: builds the resource from `service`/`environment`/`release` semantic-convention
  attributes (same as `TracingBridge`); creates a `PeriodicExportingMetricReader` wrapping
  `OtelMetricExporter` with `exportIntervalMillis` from `config.metrics?.intervalMs`;
  creates the `MeterProvider` with the resource and reader; registers the runtime gauges
  against `provider.getMeter('@pentastack/sdk')` via `registerRuntimeMetrics`. Exposes a
  public `forceFlush()` (provider passthrough) so the E2E can flush deterministically;
  `teardown()` calls `this.forceFlush()` then `provider.shutdown()` — one flush path, no
  test-only dead method.
- `registerRuntimeMetrics` (`src/metrics/runtime-metrics.ts`) — a free function
  `registerRuntimeMetrics(meter: Meter): void` (not a class: it holds no injected deps and
  its only state lives in the gauge-callback closures). Registers observable gauge callbacks:
  event-loop lag (`perf_hooks.monitorEventLoopDelay`, started once, read as `.mean`/`1e6` ms
  then `.reset()`), process CPU (`process.cpuUsage`, delta since last read), and memory
  (`process.memoryUsage().rss` only this phase — see Open Questions). No custom time-series
  machinery — the OTel meter owns aggregation.
- `createSdk` wiring (`src/sdk.ts`) — `MetricsBridge` constructed and `setup()` called
  alongside `TracingBridge.setup()` (after the context manager is registered). `teardown()`
  added to the `Lifecycle` shutdown async callback beside `tracingBridge.teardown()` so
  metrics flush before exit.
- `SdkConfig` / `SdkOptions` extended — `metrics?: { intervalMs?: number }` (default e.g.
  `60_000`ms). `resolveConfig` passes it through, parallel to `sampling`.
- New `npm` dependency: `@opentelemetry/sdk-metrics` (version-aligned to the existing
  `^2.8.0` OTel line) — exports `MeterProvider`, `PeriodicExportingMetricReader`,
  `PushMetricExporter`, `ResourceMetrics`, `DataPointType`.
- Unit tests — `OtelMetricExporter` translation + `MetricsBridge` wiring (see Testing).
- E2E test (`tests/integration/metrics.test.ts`) — builds a real `Sdk` with an
  `InMemoryExporter` override, calls `meterProvider.forceFlush()`, asserts at least one
  `MetricRecord` (`kind === 'metric'`) for each runtime gauge reaches the **same**
  `InMemoryExporter` as logs/spans.
- Sample-app update — confirm metrics series appear at the local collector.

**Already shipped (consumed, not rebuilt):** full Phase 1-6 stack — `Dispatcher`, `Exporter`
port, `Envelope`, `TelemetryEvent`/`EventContext`, `Attributes`, `TracingBridge` (resource
pattern reused), `guard()`/`guardAsync()`, `Clock`, `Diagnostics`, `Lifecycle`, `Sdk`/`Sink`,
`Pipeline`, `Dsn`, `SdkConfig`, all delivery-layer classes, `InMemoryExporter`, sample app +
collector.

**Explicitly out of scope (deferred):**

- **Histogram instruments / data points** — `registerRuntimeMetrics` ships only gauges and sums, so
  `value: number` covers everything emitted. Histogram data points (count/sum/buckets) do
  not fit one number; deferred until a histogram instrument actually exists. If one reaches
  `OtelMetricExporter` anyway, it is dropped with a `diagnostics.warn` rather than enqueued —
  never silent (§11).
- **Metric auto-instrumentation** (`@opentelemetry/host-metrics`, runtime-node, or any
  module-patching metrics package) — this _is_ subject to the loader constraint; not shipped.
- **Custom user-facing metrics API** (`sdk.getMeter()` / counters) → on demand / Phase 9.
- **Delta temporality / `selectAggregationTemporality`** — default cumulative is correct for
  gauges; add a temporality selector only if the backend requires delta.
- `PiiRedactor`, `LevelFilter`, `RateSampler` → Phase 8.

## Tech Stack

- **Language:** TypeScript, `strict` mode. Zero-tolerance rules from `CLAUDE.md` apply.
- **Runtime:** Node 18+ (`perf_hooks.monitorEventLoopDelay` available).
- **New regular dependency:** `@opentelemetry/sdk-metrics` (`^2.8.0`, aligned with existing
  OTel deps).
- **Existing dependencies used:** `@opentelemetry/api`, `@opentelemetry/resources`,
  `@opentelemetry/semantic-conventions` (all already in deps).
- **Build:** tsup — no new entry points; metrics code lives under the root `.` export.
- **Test:** Jest (unchanged) — and the E2E runs in jest (see Divergence above).

## Commands

```
Build:        npm run build
Type-check:   npm run typecheck
Test:         npm test
Single test:  npx jest <path> -t "<test name>"
Dev app:      npm run dev
Collector:    npm run collector
```

## Project Structure

New and modified files only. **New** = new file; **(extended)** = existing file gains code.

```
src/
  model/
    metric-record.ts              # MetricRecord interface                  (NEW)
  foundation/
    hr-time-to-ms.ts              # HrTime → ms; hoisted from span exporter (NEW)
  config/
    metrics-options.ts            # MetricsOptions interface (shared)       (NEW)
    options.ts                    # + metrics?: MetricsOptions              (extended)
    config.ts                     # + metrics?: MetricsOptions              (extended)
    resolve-config.ts             # + pass metrics through                  (extended)
  metrics/
    otel-metric-exporter.ts       # OtelMetricExporter: PushMetricExporter → Dispatcher  (NEW)
    metrics-bridge.ts             # MetricsBridge: MeterProvider lifecycle               (NEW)
    runtime-metrics.ts            # registerRuntimeMetrics: event-loop/CPU/memory gauges (NEW)
  tracing/
    otel-span-exporter.ts         # import shared hrTimeToMs (drop private)  (extended)
  sdk.ts                          # + MetricsBridge setup/teardown          (extended)

tests/
  metrics/
    otel-metric-exporter.test.ts  # translation unit tests                  (NEW)
    metrics-bridge.test.ts        # bridge wiring tests                     (NEW)
  integration/
    metrics.test.ts               # E2E: forceFlush → MetricRecords at InMemoryExporter (NEW)

sample-app/
  index.ts                        # confirm metrics series at collector     (extended, if needed)
```

## Code Style

Key snippets for patterns new in Phase 7. (`telemetry-event.ts` is unchanged — `'metric'`
is already in the `Kind` union.)

**`MetricRecord` — new TelemetryEvent subtype:**

```ts
import { Attributes } from '../types/attributes';
import { TelemetryEvent } from './telemetry-event';

export interface MetricRecord extends TelemetryEvent {
  kind: 'metric';
  name: string;
  unit?: string;
  value: number;
  attributes: Attributes;
}
```

Metrics are not request-scoped, so `context` carries `service`/`environment`/`release` only
(no `traceId`/`spanId`).

**`OtelMetricExporter` — adapts OTel metric data points into the shared Dispatcher**
(mirrors the live `OtelSpanExporter`: `dispatcher.enqueue` per record, SUCCESS/FAILED in
try/catch):

```ts
import { ExportResult, ExportResultCode } from '@opentelemetry/core';
import {
  DataPoint,
  DataPointType,
  GaugeMetricData,
  PushMetricExporter,
  ResourceMetrics,
  SumMetricData,
} from '@opentelemetry/sdk-metrics';
import { SdkConfig } from '../config/config';
import { Dispatcher } from '../delivery/dispatcher';
import { Diagnostics } from '../foundation/diagnostics';
import { hrTimeToMs } from '../foundation/hr-time-to-ms';
import { EventContext } from '../model/event-context';
import { MetricRecord } from '../model/metric-record';

export class OtelMetricExporter implements PushMetricExporter {
  constructor(
    private readonly dispatcher: Dispatcher,
    private readonly config: SdkConfig,
    private readonly diagnostics: Diagnostics
  ) {}

  export(
    metrics: ResourceMetrics,
    resultCallback: (result: ExportResult) => void
  ): void {
    try {
      for (const scope of metrics.scopeMetrics) {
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
      }
      resultCallback({ code: ExportResultCode.SUCCESS });
    } catch {
      resultCallback({ code: ExportResultCode.FAILED });
    }
  }

  forceFlush(): Promise<void> {
    return Promise.resolve();
  }

  shutdown(): Promise<void> {
    return Promise.resolve();
  }

  private toMetricRecord(
    metric: GaugeMetricData | SumMetricData,
    point: DataPoint<number>
  ): MetricRecord {
    const context: EventContext = Object.freeze({
      service: this.config.service,
      environment: this.config.environment,
      ...(this.config.release !== undefined && {
        release: this.config.release,
      }),
    });
    return Object.freeze({
      kind: 'metric',
      timestamp: hrTimeToMs(point.endTime),
      context,
      name: metric.descriptor.name,
      ...(metric.descriptor.unit !== '' && { unit: metric.descriptor.unit }),
      value: point.value,
      attributes: point.attributes,
    });
  }
}
```

> `MetricData` is a union discriminated by `dataPointType`; the walk narrows to
> `GAUGE`/`SUM` (the only `number`-valued variants) so `point.value` is a `number` with no
> cast. Histogram / exponential-histogram instruments hit the `else` branch and are dropped
> with a `diagnostics.warn` (visible, never silent — §11) rather than enqueued. `hrTimeToMs`
> is the shared helper hoisted to `src/foundation/hr-time-to-ms.ts`.

**`MetricsBridge` — owns the MeterProvider lifecycle** (parallel to `TracingBridge`):

```ts
import { resourceFromAttributes } from '@opentelemetry/resources';
import {
  MeterProvider,
  PeriodicExportingMetricReader,
} from '@opentelemetry/sdk-metrics';
import {
  SEMRESATTRS_DEPLOYMENT_ENVIRONMENT,
  SEMRESATTRS_SERVICE_NAME,
  SEMRESATTRS_SERVICE_VERSION,
} from '@opentelemetry/semantic-conventions';
import { SdkConfig } from '../config/config';
import { Dispatcher } from '../delivery/dispatcher';
import { Diagnostics } from '../foundation/diagnostics';
import { OtelMetricExporter } from './otel-metric-exporter';
import { registerRuntimeMetrics } from './runtime-metrics';

export class MetricsBridge {
  private provider: MeterProvider | undefined;

  constructor(
    private readonly dispatcher: Dispatcher,
    private readonly config: SdkConfig,
    private readonly diagnostics: Diagnostics
  ) {}

  setup(): void {
    const resource = resourceFromAttributes({
      [SEMRESATTRS_SERVICE_NAME]: this.config.service,
      [SEMRESATTRS_DEPLOYMENT_ENVIRONMENT]: this.config.environment,
      ...(this.config.release !== undefined && {
        [SEMRESATTRS_SERVICE_VERSION]: this.config.release,
      }),
    });
    const reader = new PeriodicExportingMetricReader({
      exporter: new OtelMetricExporter(
        this.dispatcher,
        this.config,
        this.diagnostics
      ),
      exportIntervalMillis: this.config.metrics?.intervalMs ?? 60_000,
    });
    this.provider = new MeterProvider({ resource, readers: [reader] });
    registerRuntimeMetrics(this.provider.getMeter('@pentastack/sdk'));
  }

  forceFlush(): Promise<void> {
    return this.provider?.forceFlush() ?? Promise.resolve();
  }

  async teardown(): Promise<void> {
    await this.forceFlush();
    await this.provider?.shutdown();
  }
}
```

**`registerRuntimeMetrics` — observable gauges, no module patching, no class:**

```ts
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { Meter } from '@opentelemetry/api';

export function registerRuntimeMetrics(meter: Meter): void {
  const lag = monitorEventLoopDelay();
  lag.enable();
  meter
    .createObservableGauge('process.event_loop.lag', { unit: 'ms' })
    .addCallback((r) => {
      r.observe(lag.mean / 1e6);
      lag.reset();
    });
  let lastCpu = process.cpuUsage();
  meter
    .createObservableGauge('process.cpu.usage', { unit: 'us' })
    .addCallback((r) => {
      const next = process.cpuUsage(lastCpu);
      lastCpu = process.cpuUsage();
      r.observe(next.user + next.system);
    });
  meter
    .createObservableGauge('process.memory.rss', { unit: 'By' })
    .addCallback((r) => {
      r.observe(process.memoryUsage().rss);
    });
}
```

## Testing Strategy

- **`OtelMetricExporter` unit tests** — construct with a fake `Dispatcher`; pass a synthetic
  `ResourceMetrics` (one scope, two instruments, multiple data points incl. multiple
  attribute sets); assert (a) one `Dispatcher.enqueue` call per data point; (b) each
  `MetricRecord` has correct `name`, `value`, `unit`, `attributes`, `timestamp`,
  `kind === 'metric'`; (c) `export` calls back `SUCCESS`; (d) a thrown translation calls back
  `FAILED` and never rethrows; (e) `forceFlush()`/`shutdown()` resolve without touching the
  `Dispatcher`.
- **`MetricsBridge` unit tests** — `setup()` builds a `MeterProvider` and registers the
  runtime gauges; `forceFlush()` produces at least one enqueued `MetricRecord` per gauge via
  a fake `Dispatcher`; `teardown()` flushes then shuts the provider down.
- **E2E test** (`metrics.test.ts`, **in jest** — see Divergence) — builds a real `Sdk` with
  an `InMemoryExporter` override; calls `metricsBridge.forceFlush()` (deterministic, no
  interval wait); asserts a `MetricRecord` for event-loop lag, CPU, and memory all reach the
  **same** `InMemoryExporter` payloads as logs/spans — proving the single shared `Dispatcher`.
- **Determinism:** never wait on `PeriodicExportingMetricReader`'s interval — drive collect +
  export with `forceFlush()` (mirrors Phase 6's explicit span flush). No real network. Reset
  the global meter provider in `afterEach` if a second `createSdk` runs in the same file.
- **No regressions:** all Phase 1-6 tests pass unchanged.
- **Coverage:** 85% program-wide target.

## Boundaries

**Always:**

- `OtelMetricExporter.export()` wraps its body in try/catch and calls back
  `{ code: ExportResultCode.FAILED }` on error — never throws into the OTel SDK.
- `MetricRecord` is a frozen value object; `EventContext` for metrics omits `traceId`/`spanId`.
- `MetricsBridge.teardown()` registered in the `Lifecycle` shutdown async callback beside
  `tracingBridge.teardown()` so metrics flush before exit.
- `registerRuntimeMetrics` reads OS/process counters directly — no module patching, no
  require-in-the-middle.
- Strongly typed (no `any`, no `as`), no comments, one thing per file, role-based names.
- `npm run typecheck` and `npm test` clean before commit.

**Ask first:**

- Adding any further metric instruments beyond event-loop lag / CPU / memory.
- Changing the `Dispatcher.enqueue` signature or the `EventContext` shape.
- Adding a `selectAggregationTemporality` selector (only if the backend needs delta).

**Never:**

- Construct `MeterProvider` at module import time (only inside `createSdk` → `setup()`).
- Add metric auto-instrumentation / host-metrics packages (loader constraint; out of scope).
- Add `PiiRedactor`/`LevelFilter`/`RateSampler` here (Phase 8).
- Use `as any` to coerce OTel metric types.
- Block shutdown indefinitely — `teardown()` rides the existing `shutdownTimeoutMs`.

## Success Criteria

1. `npm run build` and `npm run typecheck` are clean.
2. **`MetricRecord`:** implements `TelemetryEvent` with `kind: 'metric'`, all fields frozen;
   `telemetry-event.ts` unchanged.
3. **`OtelMetricExporter`:** translates a `ResourceMetrics` into one `MetricRecord` per data
   point with correct `name`/`value`/`unit`/`attributes`, enqueued on the `Dispatcher` —
   asserted by `otel-metric-exporter.test.ts`.
4. **`MetricsBridge`:** `setup()` registers a `MeterProvider` with a periodic reader and the
   runtime gauges; `forceFlush()` emits records; `teardown()` flushes then shuts down —
   asserted by `metrics-bridge.test.ts`.
5. **E2E (headline demo):** `metrics.test.ts` confirms event-loop lag, CPU, and memory
   `MetricRecord`s reach the **same `InMemoryExporter`** as logs/spans — i.e. all four
   signals share one `Dispatcher`, queue, retry policy, breaker, and endpoint.
6. **Config:** `metrics.intervalMs` flows through `resolveConfig`; default applied when
   omitted.
7. **No regressions:** all Phase 1-6 tests pass unchanged.

## Open Questions

1. **Export interval default** — `60_000`ms assumed. Confirm the collector/gateway's
   expected metrics cadence.
2. **Memory metric scope** — shipping `rss` only this phase (one gauge proves "memory
   appears as a series"). Add `heapUsed`/`heapTotal` when a dashboard needs the heap
   breakdown.
3. **Sample-app changes** — does the existing collector already render metric series, or does
   it need a metrics-aware view? (Out-of-scope if collector is signal-agnostic.)
