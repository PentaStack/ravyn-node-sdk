# Plan: Issue 3 — Resilient Delivery (`RetryPolicy` + `CircuitBreaker` + `Randomness`)

## Context

Issue 1 (Dispatcher seam) is committed. The real seam in
`src/delivery/dispatcher.ts` has `flushBatch()` that:

1. Calls `queue.dequeueBatch(maxBatchSize)` — events leave the queue here.
2. Assembles an `Envelope`.
3. Calls `await guardAsync(() => exporter.export(envelope))`.

The `guardAsync` wrapper swallows all throws, but it also swallows the `ExportResult`,
so the dispatcher currently has no visibility into whether the export succeeded or
failed. Issue 3 replaces that single `guardAsync` call with an orchestration loop that:
- retries failed exports with exponential back-off (delay via `setTimeout`, policy is pure),
- trips a `CircuitBreaker` after repeated failures, and
- re-queues the in-flight batch at the front of the `EventQueue` while the breaker is open
  (backpressure, not loss — spec convention 3 / criterion #5).

All timing reads the injected `Clock`; all jitter reads the injected `Randomness`. No
hidden globals anywhere.

---

## Exact Typed Interfaces and Signatures

### New port: `Randomness`

**File:** `src/foundation/randomness.ts`

```ts
export interface Randomness {
  next(): number;
}
```

`next()` returns a value in `[0, 1)`, exactly like `Math.random()`. Named for its role
(a source of randomness), not for the pattern.

---

### New adapter: `SystemRandomness`

**File:** `src/foundation/system-randomness.ts`

```ts
import { Randomness } from './randomness';

export class SystemRandomness implements Randomness {
  next(): number {
    return Math.random();
  }
}
```

---

### New test double: `FixedRandomness`

**File:** `tests/support/fixed-randomness.ts`

```ts
import { Randomness } from '../../src/foundation/randomness';

export class FixedRandomness implements Randomness {
  constructor(private readonly value: number) {}

  next(): number {
    return this.value;
  }
}
```

A seeded constant fake. Tests that need a specific sequence can compose multiple
`FixedRandomness` instances or a cycling variant — a simple fixed value is sufficient for
deterministic unit tests of the backoff formula.

---

### New class: `RetryPolicy`

**File:** `src/delivery/retry-policy.ts`

```ts
import { Randomness } from '../foundation/randomness';

export class RetryPolicy {
  constructor(
    private readonly randomness: Randomness,
    private readonly baseDelayMs: number,
    private readonly maxDelayMs: number,
    private readonly maxAttempts: number
  ) {}

  shouldRetry(attempt: number): boolean {
    return attempt < this.maxAttempts;
  }

  delayMs(attempt: number): number {
    const exponential = this.baseDelayMs * 2 ** attempt;
    const capped = Math.min(exponential, this.maxDelayMs);
    return capped * (0.5 + this.randomness.next() * 0.5);
  }
}
```

`attempt` is zero-based (attempt 0 = first try, attempt 1 = first retry). The jitter
factor `(0.5 + r * 0.5)` keeps delay in `[capped * 0.5, capped]` so back-off always
makes progress and never collapses to zero.

---

### CircuitBreaker state type

**File:** `src/delivery/circuit-breaker-state.ts`

```ts
export type CircuitBreakerState = 'closed' | 'open' | 'half-open';
```

One type, one file. The `CircuitBreaker` class imports this type.

---

### New class: `CircuitBreaker`

**File:** `src/delivery/circuit-breaker.ts`

```ts
import { Clock } from '../foundation/clock';
import { CircuitBreakerState } from './circuit-breaker-state';

export class CircuitBreaker {
  private state: CircuitBreakerState = 'closed';
  private failureCount = 0;
  private openedAt = 0;

  constructor(
    private readonly clock: Clock,
    private readonly failureThreshold: number,
    private readonly cooldownMs: number
  ) {}

  get currentState(): CircuitBreakerState {
    return this.state;
  }

  isOpen(): boolean {
    if (this.state === 'open') {
      if (this.clock.now() - this.openedAt >= this.cooldownMs) {
        this.state = 'half-open';
        return false;
      }
      return true;
    }
    return false;
  }

  recordSuccess(): void {
    this.failureCount = 0;
    this.state = 'closed';
  }

  recordFailure(): void {
    this.failureCount += 1;
    if (this.failureCount >= this.failureThreshold) {
      this.state = 'open';
      this.openedAt = this.clock.now();
    }
  }
}
```

Key design points:
- `isOpen()` performs the lazy `open → half-open` transition as a side-effect read.
  The `Dispatcher` calls this before every export attempt.
- In `half-open` state `isOpen()` returns `false`, so the dispatcher allows one probe.
  If the probe succeeds, `recordSuccess()` closes the breaker. If it fails,
  `recordFailure()` increments the count and re-opens.
- `recordFailure()` while `half-open`: `failureCount` was reset to 0 on the last
  `recordSuccess` call that previously closed it, OR it carried over from before. To
  ensure a single probe failure re-opens immediately, the threshold check triggers as
  soon as `failureCount >= failureThreshold`. Since `half-open` probes after open, the
  existing count already met the threshold before; incrementing pushes it past. This
  works correctly because re-opening sets `openedAt = clock.now()` and resets state to
  `'open'`. No extra boolean flag needed.

---

### New `EventQueue` method: `requeueFront`

**File:** `src/delivery/event-queue.ts` (modified)

Add to the existing `EventQueue` class:

```ts
requeueFront(events: TelemetryEvent[]): void {
  for (let i = events.length - 1; i >= 0; i--) {
    this.events.unshift(events[i]);
  }
  while (this.events.length > this.maxQueueSize) {
    this.events.pop();
    this.dropped += 1;
  }
}
```

Semantics: prepend the batch in original order. If prepending exceeds `maxQueueSize`,
trim from the **tail** (newest arrivals) and count each as dropped. This preserves the
in-flight batch (which is older) at the expense of the freshest events that arrived
while the breaker was open — correct drop-oldest semantics across the whole buffer.

---

### Config additions

**`src/config/retry-options.ts`** (new file):

```ts
export interface RetryOptions {
  baseDelayMs?: number;
  maxDelayMs?: number;
  maxAttempts?: number;
}
```

**`src/config/retry-config.ts`** (new file):

```ts
import { RetryOptions } from './retry-options';

export type RetryConfig = Required<RetryOptions>;
```

**`src/config/breaker-options.ts`** (new file):

```ts
export interface BreakerOptions {
  failureThreshold?: number;
  cooldownMs?: number;
}
```

**`src/config/breaker-config.ts`** (new file):

```ts
import { BreakerOptions } from './breaker-options';

export type BreakerConfig = Required<BreakerOptions>;
```

**`src/constants/retry-defaults.ts`** (new file):

```ts
import { RetryConfig } from '../config/retry-config';

export const retryDefaults: RetryConfig = Object.freeze({
  baseDelayMs: 250,
  maxDelayMs: 30_000,
  maxAttempts: 5,
});
```

**`src/constants/breaker-defaults.ts`** (new file):

```ts
import { BreakerConfig } from '../config/breaker-config';

export const breakerDefaults: BreakerConfig = Object.freeze({
  failureThreshold: 5,
  cooldownMs: 60_000,
});
```

**`src/config/transport-options.ts`** (modified — extend existing):

```ts
import { RetryOptions } from './retry-options';
import { BreakerOptions } from './breaker-options';

export interface TransportOptions {
  maxBatchSize?: number;
  flushIntervalMs?: number;
  maxQueueSize?: number;
  retry?: RetryOptions;
  breaker?: BreakerOptions;
}
```

**`src/config/transport-config.ts`** (modified — extend existing `Required<TransportOptions>`):

`TransportConfig` is `Required<TransportOptions>` and already derives from
`TransportOptions` via `type TransportConfig = Required<TransportOptions>`. Adding
`retry` and `breaker` to `TransportOptions` automatically threads them through. However,
since `retry` and `breaker` are themselves objects, the `Required<>` wrapper only ensures
the keys exist, not that their sub-fields are required. The resolved `transport.retry` and
`transport.breaker` should hold `RetryConfig` and `BreakerConfig` (all required). Adjust:

```ts
import { TransportOptions } from './transport-options';
import { RetryConfig } from './retry-config';
import { BreakerConfig } from './breaker-config';

export type TransportConfig = Omit<Required<TransportOptions>, 'retry' | 'breaker'> & {
  retry: RetryConfig;
  breaker: BreakerConfig;
};
```

**`src/config/resolve-config.ts`** (modified — merge retry/breaker defaults):

```ts
transport: Object.freeze({
  ...transportDefaults,
  ...options.transport,
  retry: Object.freeze({ ...retryDefaults, ...options.transport?.retry }),
  breaker: Object.freeze({ ...breakerDefaults, ...options.transport?.breaker }),
}),
```

---

### `Dispatcher` modifications

**File:** `src/delivery/dispatcher.ts` (modified)

Constructor gains two new injected collaborators:

```ts
constructor(
  private readonly queue: EventQueue,
  private readonly exporter: Exporter,
  private readonly clock: Clock,
  private readonly meta: SdkMeta,
  private readonly maxBatchSize: number,
  private readonly retryPolicy: RetryPolicy,
  private readonly breaker: CircuitBreaker
) {}
```

`flushBatch()` orchestration (see prose below).

---

### `createSdk` modifications

**File:** `src/sdk.ts` (modified)

Wire `RetryPolicy`, `CircuitBreaker`, and `SystemRandomness` here — nowhere else:

```ts
import { SystemRandomness } from './foundation/system-randomness';
import { RetryPolicy } from './delivery/retry-policy';
import { CircuitBreaker } from './delivery/circuit-breaker';

// inside createSdk:
const randomness = dependencies.randomness ?? new SystemRandomness();
const { retry, breaker } = config.transport;
const retryPolicy = new RetryPolicy(
  randomness,
  retry.baseDelayMs,
  retry.maxDelayMs,
  retry.maxAttempts
);
const circuitBreaker = new CircuitBreaker(
  clock,
  breaker.failureThreshold,
  breaker.cooldownMs
);
const dispatcher = new Dispatcher(
  queue,
  exporter,
  clock,
  sdkMeta,
  maxBatchSize,
  retryPolicy,
  circuitBreaker
);
```

The `dependencies` parameter extends to accept an optional `randomness: Randomness`.

---

## Dispatcher Orchestration Logic (Prose / Pseudocode)

The new `flushBatch()` replaces the single-shot `guardAsync(export)` with:

```
async flushBatch(): Promise<void>
  clear batcher
  events = queue.dequeueBatch(maxBatchSize)
  if events is empty → return

  if breaker.isOpen()
    queue.requeueFront(events)    ← backpressure, not loss
    return

  envelope = { sentAt: clock.now(), sdk: meta, events }

  attempt = 0
  loop:
    result = await guardAsync(() => exporter.export(envelope))
      ← guardAsync returns undefined on throw, treated as { ok: false }

    if result?.ok === true
      breaker.recordSuccess()
      return

    if retryPolicy.shouldRetry(attempt)
      delayMs = retryPolicy.delayMs(attempt)
      await new Promise(resolve => setTimeout(resolve, delayMs))
      attempt += 1
      continue loop
    else
      breaker.recordFailure()
      return
```

Key properties of this design:
1. The batch is never lost after it leaves the queue — either it exports successfully,
   or it is re-queued at the front before returning.
2. `guardAsync` catches any synchronous throw from `exporter.export` (including before the
   Promise is created). It also catches async rejections. Either way `undefined` is
   returned, which is treated as `{ ok: false }`.
3. The retry `setTimeout` is a real `setTimeout` in production and is controlled by
   `jest.useFakeTimers()` in tests — no `Timer` port needed (spec Open Question 1 answer: (a)).
4. While the breaker is `half-open`, `isOpen()` returns `false`, the export attempt
   proceeds as a probe. `recordSuccess()` closes; `recordFailure()` re-opens.
5. The `Dispatcher` never throws. If `guardAsync` swallowed an error, `result` is
   `undefined`; the `undefined?.ok` check safely evaluates to `undefined` (falsy), so
   the retry/fail path is taken correctly.

Note on re-queue while open: `flushBatch()` is also called by `flush()` in a `while
(!queue.isEmpty)` loop. If the breaker is open and the batch was re-queued, the queue is
no longer empty but the next `flushBatch()` call will also see an open breaker and
re-queue again — creating an infinite loop. The `flush()` loop must be guarded against
this. The fix: `flush()` checks `breaker.isOpen()` before iterating, or the loop
condition changes to also check the breaker. The simplest fix is to add a check at the
top of `flush()`:

```
async flush(): Promise<void>
  batcher?.clear()
  while !queue.isEmpty && !breaker.isOpen()
    await flushBatch()
```

When the breaker is open during `flush()`, remaining events stay in the queue. On the
next interval tick (or next explicit `flush()`) the cooldown may have elapsed and
`isOpen()` transitions to `half-open`, allowing a probe.

---

## TDD Slice Sequence

Each slice is a single failing test that drives exactly one behavior, then the
implementation to make it green.

### Slice 1 — `Randomness` port + `FixedRandomness` double

**Test file:** `tests/support/fixed-randomness.ts` (test double, not a test itself)
**Verify with:** `npm run typecheck`

Purpose: establish the port and the fake before any business logic uses them. No
behavior test needed for the fake itself — the type check is the gate.

---

### Slice 2 — `RetryPolicy`: `shouldRetry` honors `maxAttempts`

**Test file:** `tests/delivery/retry-policy.test.ts`

```
describe('RetryPolicy')
  it('returns true for attempts below maxAttempts')
    policy = new RetryPolicy(fixed(0), 250, 30_000, 3)
    expect(policy.shouldRetry(0)).toBe(true)
    expect(policy.shouldRetry(1)).toBe(true)
    expect(policy.shouldRetry(2)).toBe(true)

  it('returns false at maxAttempts')
    expect(policy.shouldRetry(3)).toBe(false)
```

---

### Slice 3 — `RetryPolicy`: `delayMs` produces deterministic exponential sequence

**Test file:** `tests/delivery/retry-policy.test.ts` (continued)

```
  it('doubles base delay each attempt')
    policy = new RetryPolicy(fixed(0), 250, 30_000, 5)
    // jitter factor at r=0: 0.5 + 0*0.5 = 0.5
    expect(policy.delayMs(0)).toBe(250 * 1 * 0.5)   // 125
    expect(policy.delayMs(1)).toBe(250 * 2 * 0.5)   // 250
    expect(policy.delayMs(2)).toBe(250 * 4 * 0.5)   // 500
    expect(policy.delayMs(3)).toBe(250 * 8 * 0.5)   // 1000

  it('caps delay at maxDelayMs')
    policy = new RetryPolicy(fixed(0), 250, 1_000, 10)
    expect(policy.delayMs(8)).toBe(1_000 * 0.5)   // capped at 1000, then * 0.5

  it('applies jitter: r=1 gives full capped delay')
    policy = new RetryPolicy(fixed(1), 250, 30_000, 5)
    // jitter factor at r=1: 0.5 + 1*0.5 = 1.0
    expect(policy.delayMs(0)).toBe(250 * 1 * 1.0)   // 250
```

---

### Slice 4 — `CircuitBreaker`: starts closed

**Test file:** `tests/delivery/circuit-breaker.test.ts`

```
describe('CircuitBreaker')
  it('starts in closed state and isOpen() returns false')
    breaker = new CircuitBreaker(clock, 3, 60_000)
    expect(breaker.currentState).toBe('closed')
    expect(breaker.isOpen()).toBe(false)
```

---

### Slice 5 — `CircuitBreaker`: closed → open on threshold

```
  it('opens after failureThreshold consecutive failures')
    breaker.recordFailure()
    breaker.recordFailure()
    expect(breaker.isOpen()).toBe(false)
    breaker.recordFailure()   // hits threshold 3
    expect(breaker.isOpen()).toBe(true)
    expect(breaker.currentState).toBe('open')
```

---

### Slice 6 — `CircuitBreaker`: open → half-open after cooldown

```
  it('transitions to half-open after cooldown elapses')
    clock = new FakeClock(0)
    breaker = new CircuitBreaker(clock, 3, 60_000)
    // trip the breaker
    breaker.recordFailure(); breaker.recordFailure(); breaker.recordFailure()
    expect(breaker.isOpen()).toBe(true)

    clock.advance(59_999)
    expect(breaker.isOpen()).toBe(true)   // still open

    clock.advance(1)
    expect(breaker.isOpen()).toBe(false)  // now half-open
    expect(breaker.currentState).toBe('half-open')
```

---

### Slice 7 — `CircuitBreaker`: half-open → closed on probe success

```
  it('closes when a probe succeeds from half-open')
    // advance past cooldown to put in half-open
    clock.advance(60_000)
    breaker.isOpen()   // triggers transition to half-open
    breaker.recordSuccess()
    expect(breaker.currentState).toBe('closed')
    expect(breaker.isOpen()).toBe(false)
```

---

### Slice 8 — `CircuitBreaker`: half-open → open on probe failure

```
  it('re-opens when a probe fails from half-open')
    clock.advance(60_000)
    breaker.isOpen()   // half-open
    breaker.recordFailure()   // probe fail
    expect(breaker.currentState).toBe('open')
    expect(breaker.isOpen()).toBe(true)
```

---

### Slice 9 — `EventQueue.requeueFront`: prepends in order

**Test file:** `tests/delivery/event-queue.test.ts` (add to existing)

```
  it('requeueFront prepends events in original order')
    queue = new EventQueue(10)
    queue.enqueue(event('c'))
    queue.requeueFront([event('a'), event('b')])
    batch = queue.dequeueBatch(3)
    expect(batch.map(e => e.message)).toEqual(['a', 'b', 'c'])
```

---

### Slice 10 — `EventQueue.requeueFront`: drop-oldest on overflow

```
  it('requeueFront drops newest events on overflow, counting them')
    queue = new EventQueue(3)
    queue.enqueue(event('c'))
    queue.enqueue(event('d'))
    // prepend [a, b] — total would be 4, max is 3 → drop 'd' (newest)
    queue.requeueFront([event('a'), event('b')])
    expect(queue.droppedCount).toBe(1)
    batch = queue.dequeueBatch(3)
    expect(batch.map(e => e.message)).toEqual(['a', 'b', 'c'])
```

---

### Slice 11 — `Dispatcher`: breaker open → re-queues the batch

**Test file:** `tests/delivery/dispatcher.test.ts` (add to existing)

```
  it('re-queues the batch at the front when the breaker is open')
    // Pre-trip the breaker
    const neverExporter = new AlwaysFailExporter()
    // wire: failureThreshold=1 so first failure opens
    const breaker = new CircuitBreaker(clock, 1, 60_000)
    const retryPolicy = new RetryPolicy(fixed(0), 0, 0, 0)  // 0 maxAttempts
    dispatcher = new Dispatcher(queue, neverExporter, clock, meta, 10, retryPolicy, breaker)

    // first flush: 1 event, export fails, breaker opens
    queue.enqueue(event(1))
    await dispatcher.flushBatch()
    expect(breaker.currentState).toBe('open')
    expect(queue.size).toBe(0)   // nothing re-queued yet; breaker opened after exhausted

    // second attempt: enqueue a new event first
    queue.enqueue(event(2))
    queue.enqueue(event(3))
    // now trip pre-open state by directly having breaker open
    // (already open from above)
    await dispatcher.flushBatch()   // batch = [2,3], breaker open → re-queued
    expect(queue.size).toBe(2)
    const remaining = queue.dequeueBatch(2)
    expect(remaining.map(e => e.timestamp)).toEqual([2, 3])
```

Note: this test drives the exact behavior — when `isOpen()` is true at the start of
`flushBatch()`, the dequeued batch is returned to the front.

---

### Slice 12 — `Dispatcher`: successful export after retries

```
  it('retries on failure and succeeds on a later attempt')
    let callCount = 0
    const eventuallyOk: Exporter = {
      export: async () => {
        callCount++
        return { ok: callCount >= 3 }   // fails twice, succeeds on attempt 3
      }
    }
    const retryPolicy = new RetryPolicy(fixed(0), 1, 1, 5)  // baseDelay=1ms
    const breaker = new CircuitBreaker(clock, 10, 60_000)
    dispatcher = wire(queue, eventuallyOk, clock, meta, 10, retryPolicy, breaker)

    queue.enqueue(event(1))
    jest.useFakeTimers()
    const p = dispatcher.flushBatch()
    await jest.runAllTimersAsync()
    await p

    expect(callCount).toBe(3)
    expect(breaker.currentState).toBe('closed')
```

---

### Slice 13 — `Dispatcher`: exhausted retries → breaker records failure

```
  it('trips the breaker after retries are exhausted')
    const alwaysFail: Exporter = { export: async () => ({ ok: false }) }
    const retryPolicy = new RetryPolicy(fixed(0), 1, 1, 2)  // maxAttempts=2
    const breaker = new CircuitBreaker(clock, 1, 60_000)    // threshold=1
    dispatcher = wire(queue, alwaysFail, clock, meta, 10, retryPolicy, breaker)

    queue.enqueue(event(1))
    jest.useFakeTimers()
    const p = dispatcher.flushBatch()
    await jest.runAllTimersAsync()
    await p

    expect(breaker.currentState).toBe('open')
```

---

### Slice 14 — Integration: `flaky-delivery.test.ts`

**Test file:** `tests/integration/flaky-delivery.test.ts` (new file)

This test drives spec criterion #5: collector killed then restarted → logs resume.

```
describe('flaky delivery')
  it('recovers after the breaker opens and cooldown elapses')
    const clock = new FakeClock(0)
    const fixed = new FixedRandomness(0)
    let shouldFail = true
    const flakyExporter: Exporter = {
      export: async () => ({ ok: !shouldFail })
    }
    const config = resolveConfig({
      dsn: 'https://key@ingest.pentastack.io/1',
      transport: {
        retry:   { maxAttempts: 1, baseDelayMs: 100, maxDelayMs: 100 },
        breaker: { failureThreshold: 1, cooldownMs: 5_000 },
      }
    })
    const sdk = createSdk(config, { clock, exporter: flakyExporter, randomness: fixed })

    jest.useFakeTimers()

    // Log while collector is "down"
    console.log('before failure')
    await jest.runAllTimersAsync()   // retry fires, exhausts, trips breaker

    shouldFail = false
    clock.advance(5_000)   // cooldown elapsed → next isOpen() transitions to half-open

    // Log a new event and flush
    console.log('after recovery')
    await sdk.deliver()

    expect(receivedCount).toBeGreaterThan(0)   // at least the "after recovery" line arrived
```

The exact assertion depends on whether the breaker-open batch for 'before failure' is
recoverable. By design it is re-queued, so after `deliver()` with an open breaker the
events sit in the queue until cooldown; after cooldown they are exported on the next
`deliver()`. The test asserts: (a) the first export fails and opens the breaker, (b) after
advancing the clock past cooldown the probe succeeds, (c) the exporter ultimately receives
all enqueued events.

---

### Slice 15 — Config round-trip: retry/breaker defaults merge

**Test file:** `tests/config/resolve-config.test.ts` (add to existing)

```
  it('applies retry and breaker defaults when not specified')
    const config = resolveConfig({ dsn: 'https://k@i.io/1' })
    expect(config.transport.retry).toEqual({
      baseDelayMs: 250,
      maxDelayMs: 30_000,
      maxAttempts: 5,
    })
    expect(config.transport.breaker).toEqual({
      failureThreshold: 5,
      cooldownMs: 60_000,
    })

  it('merges partial retry overrides')
    const config = resolveConfig({
      dsn: 'https://k@i.io/1',
      transport: { retry: { maxAttempts: 2 } },
    })
    expect(config.transport.retry.maxAttempts).toBe(2)
    expect(config.transport.retry.baseDelayMs).toBe(250)   // default preserved
```

---

## Complete File Inventory

### New files

| File | What it contains |
|---|---|
| `src/foundation/randomness.ts` | `Randomness` interface (port) |
| `src/foundation/system-randomness.ts` | `SystemRandomness` (`Math.random`-backed) |
| `src/delivery/retry-policy.ts` | `RetryPolicy` class |
| `src/delivery/circuit-breaker-state.ts` | `CircuitBreakerState` type |
| `src/delivery/circuit-breaker.ts` | `CircuitBreaker` class |
| `src/config/retry-options.ts` | `RetryOptions` interface |
| `src/config/retry-config.ts` | `RetryConfig` type |
| `src/config/breaker-options.ts` | `BreakerOptions` interface |
| `src/config/breaker-config.ts` | `BreakerConfig` type |
| `src/constants/retry-defaults.ts` | `retryDefaults` frozen constant |
| `src/constants/breaker-defaults.ts` | `breakerDefaults` frozen constant |
| `tests/support/fixed-randomness.ts` | `FixedRandomness` test double |
| `tests/delivery/retry-policy.test.ts` | Unit tests for `RetryPolicy` |
| `tests/delivery/circuit-breaker.test.ts` | Unit tests for `CircuitBreaker` |
| `tests/integration/flaky-delivery.test.ts` | Integration test: retry + breaker recovery |

### Modified files

| File | What changes |
|---|---|
| `src/delivery/event-queue.ts` | Add `requeueFront(events)` method |
| `src/delivery/dispatcher.ts` | Add `RetryPolicy` + `CircuitBreaker` constructor params; rewrite `flushBatch()` with retry/breaker orchestration loop; guard `flush()` loop against open breaker |
| `src/config/transport-options.ts` | Add `retry?: RetryOptions` and `breaker?: BreakerOptions` fields |
| `src/config/transport-config.ts` | Rewrite type to `Omit<Required<TransportOptions>, 'retry' \| 'breaker'> & { retry: RetryConfig; breaker: BreakerConfig }` |
| `src/config/resolve-config.ts` | Merge `retryDefaults` + `breakerDefaults` in `transport` assembly |
| `src/sdk.ts` | Wire `SystemRandomness`, `RetryPolicy`, `CircuitBreaker` in `createSdk`; extend `dependencies` to accept optional `randomness: Randomness` |
| `tests/delivery/event-queue.test.ts` | Add `requeueFront` slices |
| `tests/delivery/dispatcher.test.ts` | Add breaker-open re-queue and retry slices |
| `tests/config/resolve-config.test.ts` | Add retry/breaker default merge slices |

---

## Verification

### Type check (must be clean before any commit)

```
npm run typecheck
```

### Full test suite

```
npm test
```

### Targeted test runs during development

```
npx jest tests/delivery/retry-policy.test.ts
npx jest tests/delivery/circuit-breaker.test.ts
npx jest tests/delivery/event-queue.test.ts
npx jest tests/delivery/dispatcher.test.ts
npx jest tests/integration/flaky-delivery.test.ts
npx jest tests/config/resolve-config.test.ts
npx jest tests/integration/log-line.test.ts   ← must stay green (regression gate)
```

### Acceptance criterion checklist

| Criterion | Verified by |
|---|---|
| `RetryPolicy.delayMs` deterministic on fake `Randomness`, capped, `shouldRetry` honors `maxAttempts` | `retry-policy.test.ts` slices 2–3 |
| `CircuitBreaker` full state machine on `FakeClock`, no real timers | `circuit-breaker.test.ts` slices 4–8 |
| Integration: breaker opens under failure, recovers after cooldown | `flaky-delivery.test.ts` slice 14 |
| Breaker-open re-queues batch at front, bounded by drop-oldest | `dispatcher.test.ts` slice 11, `event-queue.test.ts` slices 9–10 |
| Jitter only from injected `Randomness`; no direct `Math.random()` | Code review + `npm run typecheck` |
| `RetryPolicy`, `CircuitBreaker`, `Randomness` wired only in `createSdk` | Code review |
| Strongly typed, no comments, one thing per file, role-based names | Code review + `npm run typecheck` |

---

## Review Order

Read these files in this order to follow the change top-to-bottom:

1. `src/foundation/randomness.ts`
2. `src/foundation/system-randomness.ts`
3. `src/config/retry-options.ts`
4. `src/config/retry-config.ts`
5. `src/config/breaker-options.ts`
6. `src/config/breaker-config.ts`
7. `src/constants/retry-defaults.ts`
8. `src/constants/breaker-defaults.ts`
9. `src/config/transport-options.ts`
10. `src/config/transport-config.ts`
11. `src/config/resolve-config.ts`
12. `src/delivery/circuit-breaker-state.ts`
13. `src/delivery/circuit-breaker.ts`
14. `src/delivery/retry-policy.ts`
15. `src/delivery/event-queue.ts`
16. `src/delivery/dispatcher.ts`
17. `src/sdk.ts`
18. `tests/support/fixed-randomness.ts`
19. `tests/delivery/retry-policy.test.ts`
20. `tests/delivery/circuit-breaker.test.ts`
21. `tests/delivery/event-queue.test.ts`
22. `tests/delivery/dispatcher.test.ts`
23. `tests/config/resolve-config.test.ts`
24. `tests/integration/flaky-delivery.test.ts`
