# Phase 6 — Traces · Issues

Vertical-slice tickets derived from
[`../specs/phase-6-traces.md`](../specs/phase-6-traces.md).
Contract: [`ARCHITECTURE.md`](../../../ARCHITECTURE.md) §12 · scope:
[`ROADMAP.md`](../../../ROADMAP.md) Phase 6. Builds on Phase 5 (OTel context wiring,
ContextAccessor, ContextEnricher, ExpressIntegration, shared Dispatcher).

Phase 6 adds real distributed tracing: `OtelSpanExporter` translates OTel `ReadableSpan`
objects into our `Envelope` and hands off to the shared `Dispatcher`; `TracingBridge`
configures the `NodeTracerProvider`, resource attributes, head sampler, W3C propagation,
and auto-instrumentation. `ContextAccessor` (already reading real spans via
`trace.getSpanContext(context.active())`) requires no changes.

## Issues (dependency order)

| #                                             | Title                                                                      | Type | Blocked by | Success criteria |
| --------------------------------------------- | -------------------------------------------------------------------------- | ---- | ---------- | ---------------- |
| [1](./01-otel-span-exporter-tracing-bridge.md) | SpanRecord model + OtelSpanExporter + TracingBridge + createSdk wiring    | AFK  | —          | #2, #3, #4, #8   |
| [2](./02-auto-instrumentation-e2e.md)          | Auto-instrumentation + W3C propagation + E2E span tree                    | AFK  | 1          | #5, #6, #7       |

```
1 · SpanRecord + OtelSpanExporter + TracingBridge
    (Kind union + SpanRecord, OtelSpanExporter, TracingBridge setup/teardown,
     sampling config, new OTel SDK deps, createSdk wiring)
        ↓
2 · Auto-instrumentation + W3C propagation + E2E
    (HttpInstrumentation + ExpressInstrumentation registered in TracingBridge,
     W3C traceparent propagator wired, E2E: HTTP request → span tree + traceId correlation,
     sample-app update)
```

Success-criteria numbers refer to the spec's **Success Criteria** §. Criteria #1 (clean
build/typecheck) and #7 (no Phase 1-5 regressions) are cross-cutting acceptance criteria
baked into every issue, not separate tickets.
