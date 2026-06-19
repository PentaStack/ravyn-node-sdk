# Issue 2 — resolveConfig validation + TLS/Diagnostics regression locks

**Type:** AFK · **Slice of** `docs/implementations/phase-8/specs/phase-8-processing-security.md`

## What to build

Make config **fail closed**. A single `validateOptions(options)` runs at the top of
`resolveConfig` and throws `ConfigError` on bad input — the one place the SDK is allowed to
throw at the host, because it is setup-time and developer-facing (§3 principle 7, §15). The two
security-gate items that already shipped in earlier phases — TLS enforcement (`Dsn`) and
Diagnostics DSN-scrubbing — are **locked with regression tests** here, not rebuilt.

**`validateOptions` (`src/config/validate-options.ts`):**

- `requireRatio(name, value)` — `value ∈ [0, 1]` when provided, else `ConfigError`.
- `requirePositive(name, value)` — finite and `> 0` when provided, else `ConfigError`.
- Validates: `sampling.traces` and `sampling.rate` as ratios; `transport.maxBatchSize`,
  `flushIntervalMs`, `maxQueueSize`, `shutdownTimeoutMs`,
  `retry.{baseDelayMs,maxDelayMs,maxAttempts}`, `breaker.{failureThreshold,cooldownMs}`, and
  `metrics.intervalMs` as positives.
- Does **not** duplicate DSN/TLS validation — `Dsn` continues to own that.

**Wiring (`src/config/resolve-config.ts`):**

- Call `validateOptions(options)` as the first statement of `resolveConfig`, before any
  resolution, so invalid config throws at `init()` and never at runtime.

**Regression locks (no production code change expected):**

- `Dsn` rejects non-`https:` non-loopback endpoints with `ConfigError` but accepts loopback
  `http` (`localhost`/`127.0.0.1`/`::1`).
- `Diagnostics` output never contains the DSN public key or endpoint.

## Acceptance criteria

- [ ] Invalid config (`sampling.traces = 1.5`, `sampling.rate = -0.1`,
  `transport.maxBatchSize = 0`, negative `flushIntervalMs`, `metrics.intervalMs = -1`) each
  throws `ConfigError` at `resolveConfig` time — asserted by `validate-options.test.ts`.
- [ ] Valid and omitted inputs resolve cleanly; the resolved config stays frozen; existing
  `resolve-config*.test.ts` pass unchanged.
- [ ] `Dsn` rejects `http://ingest.example.com` with `ConfigError` and accepts
  `http://localhost` — asserted by an extended `dsn.test.ts`.
- [ ] `Diagnostics` never emits the DSN public key or endpoint — asserted by an extended
  `diagnostics.test.ts`.
- [ ] `npm run build` and `npm run typecheck` are clean.
- [ ] All Phase 1–7 tests pass unchanged.
- [ ] Strongly typed (no `any`, no `as`), no comments, one thing per file.

## Blocked by

None - can start immediately.
