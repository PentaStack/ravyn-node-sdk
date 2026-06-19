# Phase 7 — Metrics · Issues

Vertical-slice tickets derived from
[`../specs/phase-7-metrics.md`](../specs/phase-7-metrics.md).
Contract: [`ARCHITECTURE.md`](../../../ARCHITECTURE.md) §12 · scope:
[`ROADMAP.md`](../../../ROADMAP.md) Phase 7. Builds on Phase 6 (`TracingBridge`,
`OtelSpanExporter`, shared `Dispatcher`, `Lifecycle` teardown sequence, OTel resource
attributes).

Phase 7 adds the fourth and most independent signal — metrics — reusing the existing shared
`Dispatcher`. A `MeterProvider` with a `PeriodicExportingMetricReader` collects runtime gauges
(event-loop lag, CPU, memory); `OtelMetricExporter` translates each data point into a
`MetricRecord` and enqueues it on the same `Dispatcher` that logs, errors, and spans use.
After this phase all four signals flow through one queue, one retry policy, one circuit
breaker, and one endpoint. Unlike Phase 6, nothing is module-patched, so the E2E runs in jest.

## Issues (dependency order)

| #                                                  | Title                                                            | Type | Blocked by | Success criteria |
| -------------------------------------------------- | --------------------------------------------------------------- | ---- | ---------- | ---------------- |
| [1](./01-metric-record-otel-metric-exporter.md)     | MetricRecord model + OtelMetricExporter + shared hrTimeToMs + config | AFK  | —          | #2, #3, #6       |
| [2](./02-metrics-bridge-runtime-gauges-e2e.md)      | MetricsBridge + runtime gauges + createSdk wiring + E2E          | AFK  | 1          | #4, #5           |

```
1 · MetricRecord + OtelMetricExporter + shared hrTimeToMs
    (metrics config through resolveConfig, MetricRecord subtype, OtelMetricExporter
     translation → Dispatcher.enqueue, hrTimeToMs hoisted to foundation, sdk-metrics dep)
        ↓
2 · MetricsBridge + runtime gauges + createSdk wiring + E2E
    (registerRuntimeMetrics gauges, MetricsBridge MeterProvider lifecycle, createSdk
     setup/teardown beside TracingBridge, headline E2E: forceFlush → MetricRecords at
     the same InMemoryExporter as logs/spans, sample-app confirmation)
```

Success-criteria numbers refer to the spec's **Success Criteria** §. Criteria #1 (clean
build/typecheck) and #7 (no Phase 1-6 regressions) are cross-cutting acceptance criteria baked
into every issue, not separate tickets.
