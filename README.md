# @pentastack/sdk

Node.js telemetry SDK for the [Pentastack](./docs/ARCHITECTURE.md) ingestion gateway. Captures
**logs, errors, traces, and metrics** and ships them to your project's DSN — without ever
crashing the host app.

- **Zero-config capture.** `console.*`, Pino, Winston, and raw `stdout` are patched
  automatically; uncaught exceptions and unhandled rejections are reported with structured stack
  traces.
- **Never throws into your app.** Every host boundary is fault-isolated; an SDK fault degrades the
  SDK, never your process.
- **One pipe for all four signals.** Logs/errors and OTel traces/metrics share one queue, retry
  policy, circuit breaker, and endpoint.
- **Dual ESM + CJS**, typed, with optional `express` / `nestjs` subpath integrations.

## Install

```sh
npm install @pentastack/sdk
```

Framework integrations rely on **peer dependencies** you already have — `express`, `pino`,
`winston`, `@nestjs/*`. None are pulled in unless you use them.

## Quick start

Call `init()` once, as early as possible (before your loggers are created — see
[Load order](#load-order)).

**ESM**

```js
import { init } from '@pentastack/sdk';

const sdk = init({
  dsn: 'https://<publicKey>@ingest.pentastack.io/<projectId>',
  service: 'my-api',
  environment: 'production',
  release: 'my-api@1.4.2',
});

console.log('hello'); // captured and shipped

await sdk.deliver(); // flush on demand (optional; auto-flushes on a timer + shutdown)
```

**CJS**

```js
const { init } = require('@pentastack/sdk');

const sdk = init({
  dsn: 'https://<publicKey>@ingest.pentastack.io/<projectId>',
  service: 'my-api',
  environment: 'production',
});

console.log('hello');
```

That's the whole integration — no transports to register, no logger to wrap. Runnable versions
live in [`examples/sample-app`](./examples/sample-app) (`index.mjs` / `index.cjs`) with a throwaway
collector in [`examples/collector.mjs`](./examples/collector.mjs).

## API

```ts
init(options): Sdk | undefined        // idempotent; undefined when enabled: false
captureException(error): void         // report a caught error
flush(): Promise<void>                // drain the queue now
shutdown(): Promise<void>             // flush + dispose (also runs on SIGTERM/SIGINT)
```

`init()` returns `undefined` when `enabled: false`, and the facade calls
(`captureException`/`flush`/`shutdown`) are safe no-ops in that state — no `if (sdk)` guards
needed at your call sites.

## Express

```js
import { init } from '@pentastack/sdk';
import { ExpressIntegration } from '@pentastack/sdk/express';

const sdk = init({ dsn: '...' });
const pentastack = new ExpressIntegration();
pentastack.setup(sdk);

// ...register routes first...
app.use(pentastack.errorHandler()); // last middleware: reports thrown errors, then re-throws
```

## NestJS

```ts
import { init } from '@pentastack/sdk';
import { NestIntegration, PentastackModule } from '@pentastack/sdk/nestjs';

const sdk = init({ dsn: '...' });
const pentastack = new NestIntegration();
pentastack.setup(sdk);

@Module({
  imports: [PentastackModule.forRoot(pentastack)], // registers the global exception filter
})
export class AppModule {}
```

## Configuration

`dsn` is the only required option. Resolution precedence is **defaults → environment variables →
`init()` options**; invalid config throws at `init()` (the only place the SDK throws — setup-time,
developer-facing).

```ts
init({
  dsn: 'https://<publicKey>@ingest.pentastack.io/<projectId>', // required
  service: 'my-api',
  environment: 'production',
  release: 'my-api@1.4.2',
  enabled: true,        // false → no-op SDK, nothing patched
  debug: false,         // SDK-internal diagnostics to the original stderr
  transport: { maxBatchSize: 100, flushIntervalMs: 5000, maxQueueSize: 10000 },
  sampling: { /* head-sampling ratio for traces */ },
  metrics: { /* runtime metrics */ },
  pii: { fields: ['password', 'authorization'], redactDefaults: true },
});
```

## Load order

`init()` patches the logger write paths in place. A logger constructed **before** `init()` may
have already cached the original `stdout.write`, so call `init()` first. The SDK inspects the
module cache at startup and warns loudly (via `debug`) if a known logger was loaded too early.

## License

See repository.
