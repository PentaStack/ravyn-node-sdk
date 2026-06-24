import { MetricsOptions } from './metrics-options';
import { PiiOptions } from './pii-options';
import { SamplingOptions } from './sampling-options';
import { TracingOptions } from './tracing-options';
import { TransportOptions } from './transport-options';

export interface SdkOptions {
  /** Pentastack ingestion endpoint, as a data source name. Required. */
  dsn: string;
  /**
   * Service name attached to every telemetry event.
   * @default "unknown-service"
   */
  service?: string;
  /**
   * Deployment environment (e.g. "production", "staging").
   * @default "production"
   */
  environment?: string;
  /** Release identifier (e.g. version or commit sha) attached to events. */
  release?: string;
  /**
   * Master switch. When false, `init()` returns undefined and nothing starts.
   * @default true
   */
  enabled?: boolean;
  /**
   * Emit internal SDK diagnostics to the console.
   * @default false
   */
  debug?: boolean;
  /** Batching, queueing, retry, and circuit-breaker tuning. */
  transport?: TransportOptions;
  /** Sampling rates for logs/errors and traces. */
  sampling?: SamplingOptions;
  /** Distributed tracing toggle. */
  tracing?: TracingOptions;
  /** Metrics export tuning. */
  metrics?: MetricsOptions;
  /** PII redaction configuration. */
  pii?: PiiOptions;
}
