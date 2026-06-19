# Issue 2 — MetricsBridge + runtime gauges + createSdk wiring + E2E

**Type:** AFK · **Slice of** `docs/implementations/phase-7/specs/phase-7-metrics.md`

## What to build

The lifecycle + headline-demo tracer bullet: the bridge that owns the `MeterProvider`, the
runtime gauges it registers, the `createSdk` wiring that starts and tears it down, and the E2E
proving the fourth signal shares the same `Dispatcher` as logs and spans. No module
patching — `registerRuntimeMetrics` reads `process`/`perf_hooks` counters directly inside
observable-gauge callbacks, so gauges fire under jest and the E2E lives in jest (driven by an
explicit `forceFlush()`, the metrics analogue of Phase 6's explicit span flush). No plain-node
demo split.

**`registerRuntimeMetrics` (`src/metrics/runtime-metrics.ts`):**

- A free function `registerRuntimeMetrics(meter: Meter): void` — not a class (no injected
  deps; the only state lives in the gauge-callback closures).
- Registers three observable gauges:
  - `process.event_loop.lag` (`ms`) — `perf_hooks.monitorEventLoopDelay()` enabled once, read
    as `.mean / 1e6` then `.reset()` per callback.
  - `process.cpu.usage` (`us`) — `process.cpuUsage(lastCpu)` delta since last read, observing
    `user + system`; refresh the `lastCpu` baseline each callback.
  - `process.memory.rss` (`By`) — `process.memoryUsage().rss`. `rss` only this phase; add
    `heapUsed`/`heapTotal` later if a dashboard needs the heap breakdown.
- No custom time-series machinery — the OTel meter owns aggregation.

**`MetricsBridge` (`src/metrics/metrics-bridge.ts`):**

- Constructor: `(dispatcher: Dispatcher, config: SdkConfig, diagnostics: Diagnostics)` —
  `diagnostics` is forwarded to `OtelMetricExporter` (which warns on unsupported metrics).
- `setup()`:
  1. Build the resource from `SEMRESATTRS_SERVICE_NAME`, `SEMRESATTRS_DEPLOYMENT_ENVIRONMENT`,
     and `SEMRESATTRS_SERVICE_VERSION` (when `config.release` present) — same as `TracingBridge`.
  2. Create `PeriodicExportingMetricReader` wrapping `OtelMetricExporter(dispatcher, config, diagnostics)`
     with `exportIntervalMillis: config.metrics?.intervalMs ?? 60_000`.
  3. Create `MeterProvider({ resource, readers: [reader] })`.
  4. `registerRuntimeMetrics(provider.getMeter('@pentastack/sdk'))`.
- `forceFlush()` — public passthrough to `provider.forceFlush()` (resolves when no provider),
  so the E2E can flush deterministically.
- `teardown()` — `await this.forceFlush()` then `await provider.shutdown()` (one flush path,
  no test-only dead method). Must not block beyond the existing `shutdownTimeoutMs`.
- **Never** construct `MeterProvider` at module import — only inside `setup()`.

**`createSdk` wiring (`src/sdk.ts`):**

- Construct `MetricsBridge(dispatcher, config, diagnostics)` and call `setup()` alongside
  `TracingBridge.setup()` (after the context manager is registered).
- Register `() => metricsBridge.teardown()` in the `Lifecycle` shutdown async callback beside
  `tracingBridge.teardown()` so metrics flush before exit.

**Sample-app update (`sample-app/index.ts`, if needed):**

- Confirm runtime metric series (event-loop lag / CPU / `rss`) appear at the local collector
  through the same delivery path. Out of scope if the collector is signal-agnostic and already
  renders them.

**E2E test (`tests/integration/metrics.test.ts`, in jest):**

- Build a real `Sdk` with an `InMemoryExporter` override.
- Call `metricsBridge.forceFlush()` (deterministic — never wait on the reader interval).
- Assert a `MetricRecord` (`kind === 'metric'`) for event-loop lag, CPU, and memory all reach
  the **same** `InMemoryExporter` payloads as logs/spans — proving the single shared
  `Dispatcher`, queue, retry policy, breaker, and endpoint.
- Reset the global meter provider in `afterEach` if a second `createSdk` runs in the same file.

## Acceptance criteria

- [ ] `MetricsBridge.setup()` registers a `MeterProvider` with a `PeriodicExportingMetricReader`
      wrapping `OtelMetricExporter` and the three runtime gauges; never constructs the provider at
      import time.
- [ ] `MetricsBridge.forceFlush()` produces at least one enqueued `MetricRecord` per gauge via
      a fake `Dispatcher`; `teardown()` flushes then shuts the provider down — asserted by
      `metrics-bridge.test.ts`.
- [ ] `createSdk` calls `metricsBridge.setup()` and registers `metricsBridge.teardown()` in the
      `Lifecycle` shutdown sequence beside `tracingBridge.teardown()`.
- [ ] `metrics.test.ts` confirms event-loop lag, CPU, and memory `MetricRecord`s reach the same
      `InMemoryExporter` as logs/spans after `forceFlush()` — all four signals share one `Dispatcher`.
- [ ] `metrics.intervalMs` default of `60_000` is applied when the config omits it.
- [ ] Sample-app runs without error with `MetricsBridge` wired.
- [ ] `npm run build` and `npm run typecheck` are clean.
- [ ] All Phase 1-6 tests pass unchanged.
- [ ] Strongly typed (no `any`, no `as`), no comments, one thing per file.

## Blocked by

Issue 1 (`OtelMetricExporter`, `MetricRecord`, and `metrics` config must exist before the
bridge can wrap the exporter in a reader and the E2E can assert `MetricRecord`s).
