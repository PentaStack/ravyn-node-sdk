# Phase 8 — Processing & Security Hardening · Issues

Vertical-slice tickets derived from
[`../specs/phase-8-processing-security.md`](../specs/phase-8-processing-security.md).
Contract: [`ARCHITECTURE.md`](../../../ARCHITECTURE.md) §3 (fail-closed/fail-open), §10
(processing), §15 (config), §16 (security) · scope:
[`ROADMAP.md`](../../../ROADMAP.md) Phase 8 + the **Security gate**. Builds on the Phase 1–7
stack: the `Pipeline`/`Processor` chain, `ContextEnricher`, `Dispatcher`, `resolveConfig()`,
`Dsn`, `Diagnostics`, and the injected `Clock`/`Randomness` seams.

Phase 8 closes the **security gate**: PII redaction and config validation are prerequisites
before any real/production traffic. `PiiRedactor` masks sensitive fields **before the queue**
so nothing unredacted is ever buffered or sent; `resolveConfig` fails **loud and early** at
`init()`; `RateSampler` cuts volume probabilistically via the injected `Randomness`. TLS
enforcement (`Dsn`) and Diagnostics DSN-scrubbing already shipped in earlier phases — this
phase locks them with regression tests, it does not rebuild them.

**Decided in spec review:** `LevelFilter` + the log-level model work is **deferred** (the
`LogRecord` model carries no `level` and the sources discard it); the env-var config layer is
**deferred**; redacting `ErrorEvent.message` is an **accepted known limitation**.

## Issues (dependency order)

| #                                              | Title                                                       | Type | Blocked by | Success criteria |
| ---------------------------------------------- | ----------------------------------------------------------- | ---- | ---------- | ---------------- |
| [1](./01-pii-redactor-config-wiring.md)        | PiiRedactor + `pii` config + pipeline wiring                | AFK  | —          | #2, #4           |
| [2](./02-resolve-config-validation-tls-diagnostics.md) | resolveConfig validation + TLS/Diagnostics regression locks | AFK  | —          | #3, #5, #6       |
| [3](./03-rate-sampler-config-wiring.md)        | RateSampler + `sampling.rate` config + pipeline wiring      | AFK  | 1          | #7               |

```
1 · PiiRedactor + pii config + pipeline wiring   (the security gate, headline)
    (pii option → resolveConfig redact list, PiiRedactor masks attributes by field
     name recursively, isLogRecord/isPlainObject guards, redaction-defaults,
     wired after ContextEnricher → password/Authorization arrive [REDACTED])
        ↓
3 · RateSampler + sampling.rate config + pipeline wiring
    (sampling.rate → resolveConfig, RateSampler via injected Randomness, no-op at
     rate=1, deterministic under FixedRandomness, last in the chain)

2 · resolveConfig validation + TLS/Diagnostics regression locks   (independent)
    (validateOptions fail-closed at init(), non-TLS DSN rejected, DSN never logged)
```

Success-criteria numbers refer to the spec's **Success Criteria** §. Criterion #1 (clean
build/typecheck) and "no Phase 1–7 regressions" are cross-cutting acceptance criteria baked
into every issue, not separate tickets.
