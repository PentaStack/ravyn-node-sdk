# Review: Issue 1 — SpanRecord + OtelSpanExporter + TracingBridge

## Verdict

PASS (MINOR fix applied)

Resolution: the dead `clock` parameter was **removed** from both `OtelSpanExporter` and
`TracingBridge` constructors and all call sites (`sdk.ts`, `otel-span-exporter.test.ts`,
`tracing-bridge.test.ts`). Decision 4's "keep for Issue-2 signature stability" waiver was
declined — Issue 2 (auto-instrumentation + W3C propagation + E2E) gives neither class a
clock consumer (spans carry their own `startTime`/`endTime`; the `Dispatcher` stamps
`sentAt`). Re-adding is a trivial mechanical edit if a consumer ever appears. Post-fix:
`npm run typecheck` clean, `npm test` 203 passed / 52 suites, `npm run build` clean. The
NITPICK (`SpanStatus` annotation) was left as-is — harmless and documents intent.

Gates are green: `npm run typecheck` clean (proves no `any`/`as` slipped through), and
`npm test` is 203 passed / 52 suites with zero edits to any pre-existing test file. The five
OTel packages are in `dependencies`. All R1–R5 reconciliation notes are honored in code. The
single thing standing between this and a clean PASS is the dead `clock` parameter threaded
through two constructors — a YAGNI hit the ponytail lens rejects independent of the plan's
blessing.

## Findings

### [MINOR] Dead `clock` parameter threaded through both tracing constructors

File: `src/tracing/otel-span-exporter.ts:14`, `src/tracing/tracing-bridge.ts:23`

Problem: `OtelSpanExporter` and `TracingBridge` both take `private readonly clock: Clock` with
**zero consumers**. Under R1 the exporter no longer stamps `envelope.sentAt` (the `Dispatcher`
does), so nothing reads `clock`; `TracingBridge` only forwards it into the exporter that ignores
it. This is textbook speculative generalization — a parameter carried for a caller that does not
yet exist. The ponytail / lazy-senior lens is independent of the plan, and "Decision 4 keeps it
for the prescribed Issue-2 signature" is exactly the kind of forward-looking justification the
lens declines: add the parameter when Issue 2's E2E actually needs it (one edit at both call
sites, fully mechanical). Threading an unused dependency through a constructor is the cost you
pay now to save a trivial edit later — the wrong trade.

Counter-argument explicitly weighed: the plan's Decision 4 cites the phase-5 `Randomness.bytes`
precedent (a member declared before its first consumer) and the fact that the issue/spec/Issue-2
E2E all assume `OtelSpanExporter(dispatcher, config, clock)`. If the team values signature
stability across the two-issue slice over strict YAGNI, this is defensible and can be waived. But
it should be a *conscious* waiver, not an invisible one — hence MINOR, not NITPICK.

Fix (if not waived): drop `clock` from both constructors and from the `new OtelSpanExporter(...)`
call in `tracing-bridge.ts:39` and the `new TracingBridge(dispatcher, config, clock)` call in
`sdk.ts:208`. Tests construct with `new FakeClock(0)` as the third arg — those three call sites
(`otel-span-exporter.test.ts`, `tracing-bridge.test.ts`) drop the argument too. Re-add in Issue 2
the moment a consumer appears.

### [NITPICK] `SpanStatus` re-imported in the exporter only for an annotation

File: `src/tracing/otel-span-exporter.ts:8,43`

Problem: `SpanStatus` is imported solely to annotate the local `status` const at line 43. The
annotation adds no safety the inferred object literal lacks (the return type `SpanRecord` already
constrains `status`), and `Object.freeze` returns the frozen type regardless. Minor — the import
is real usage and harmless. Could drop the annotation and the import for one fewer coupling, but
leaving it is also fine; it documents intent. No action required.

## What's good

- **R1 (enqueue, not `Dispatcher.export`)** — `export()` loops `this.dispatcher.enqueue(...)`
  per span (`otel-span-exporter.ts:19-21`). No `Envelope` is built in the adapter; the
  `Dispatcher` still owns envelope construction, so all four signals share one
  queue/retry/breaker/endpoint as ARCHITECTURE §11–12 demands. No `Dispatcher.export` method was
  added.
- **R2 (sync try/catch → FAILED)** — body is synchronous, wrapped in `try/catch`; happy path
  returns `ExportResultCode.SUCCESS`, throw path returns `FAILED` (`otel-span-exporter.ts:17-25`).
  The FAILED test drives it with a real `Dispatcher` whose `enqueue` throws — exactly the boundary
  "never throw into OTel."
- **R3 (v2 API)** — `resourceFromAttributes(...)` and the `spanProcessors: [...]` constructor arg
  are used; no `new Resource()`, no `addSpanProcessor()` (`tracing-bridge.ts:28,38`). Compiles
  against the installed v2.8.0 packages.
- **R4 (no cast on attributes)** — `attributes: span.attributes` with no `as`
  (`otel-span-exporter.ts:58`); typecheck confirms it assigns.
- **R5 (scope trim)** — no `registerInstrumentations`, no propagator. Exactly resource + sampler +
  provider + `BatchSpanProcessor` + `register()`.
- **Teardown-then-drain order (Decision 7)** — `sdk.ts:244-247` runs
  `await tracingBridge.teardown()` **then** `await dispatcher.drainForShutdown()` inside the
  `Lifecycle` `flush` callback, not the `stopProcessing` lambda. This is load-bearing: the
  processor flush enqueues spans, which only ship if the drain runs after. Correct. The callback
  keeps the same `() => Promise<void>` shape, so no Lifecycle regression.
- **Immutability at rest** — `SpanRecord`, its `context`, and its `status` are all `Object.freeze`d
  (`otel-span-exporter.ts:36,43,48`). `resolveConfig` freezes the config including the new
  `sampling` passthrough.
- **Conditional-spread optionals** — `release`, `parentSpanId`, `status.message`, and `sampling`
  are all omitted when absent (no `key: undefined` noise), matching the phase-5 `release`
  precedent. `Kind` widening with `'span'` is additive; verified no exhaustive switch over `Kind`
  breaks.
- **Test doubles per Decision 3a (zero `as`)** — `recording-dispatcher.ts` builds a **real**
  `Dispatcher` from real collaborators and uses typed `jest.spyOn(dispatcher, 'enqueue')`;
  `make-readable-span.ts` returns a fully-typed `: ReadableSpan` literal with v2 members
  (`instrumentationScope`, `parentSpanContext`). No `as unknown as` anywhere. The exporter reads
  `span.parentSpanContext?.spanId` (`otel-span-exporter.ts:47`), agreeing with the v2 factory — the
  caveat in Decision 3a was handled correctly.
- **Tests assert behavior, not implementation** — captured events are narrowed via a real type
  guard `isSpanRecord` (not a cast); duration math is asserted on real HrTime inputs
  (`5ms`, `500ms`); sampling 0/1 drives a real provider end-to-end through `teardown()`'s flush.
  Doubles are minimal and real. No false-confidence shortcuts spotted.

## Doc-sync notes (non-blocking)

- **Issue acceptance lines 39-40, 73, 79** still describe the spec-era behavior — "wraps in a
  frozen `Envelope`, calls `Dispatcher.export(envelope)`" and "when `Dispatcher.export` rejects."
  The plan's R1/R2 already restate these; the issue file itself should be annotated so a future
  reader doesn't think the code drifted from acceptance. Code matches the **plan's** restatement,
  which is the binding contract.
- **Semantic-convention keys** — the bridge uses the deprecated-but-present `SEMRESATTRS_*`
  aliases (`tracing-bridge.ts:7-11`) as the issue names them. The stable v2 keys are
  `ATTR_SERVICE_NAME` / `ATTR_SERVICE_VERSION` / `ATTR_DEPLOYMENT_ENVIRONMENT_NAME`. Switching is a
  future cleanup, correctly out of Issue 1 scope — but flag it so it isn't forgotten before these
  aliases are dropped in a later OTel major.
- **Spans bypass the `Pipeline` (security note).** Logs and errors flow through `sdk.emit()` →
  `Pipeline` (currently `ContextEnricher`, later `PiiRedactor`). Spans go straight to
  `dispatcher.enqueue()` (`otel-span-exporter.ts:20`), which is correct per R1 and the shared-queue
  principle. Consequence: when `PiiRedactor` lands at the Phase-8 security gate, it will **not**
  touch span `attributes` unless explicitly wired into the span path. Span attributes
  (`http.url`, `db.statement`, headers) are a classic PII carrier. Worth one line in the Phase-8
  plan so spans aren't silently exempt from redaction before real traffic flows.

## Pre-existing (not a finding against this issue)

- The `npm test` "worker process failed to exit gracefully" warning is **pre-existing and
  unrelated**: it persists with all `tests/tracing/*` excluded (190 tests) and does **not** appear
  in any tracing suite run in isolation. No `forceExit` is configured; the new BatchSpanProcessor
  timer is `.unref()`d by OTel and shut down by `teardown()`. Out of Issue 1 scope, but worth a
  separate cleanup ticket.
