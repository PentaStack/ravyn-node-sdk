import { Meter, metrics } from '@opentelemetry/api';
import { resourceFromAttributes } from '@opentelemetry/resources';
import {
  MeterProvider,
  PeriodicExportingMetricReader,
} from '@opentelemetry/sdk-metrics';
import {
  ATTR_SERVICE_NAME,
  ATTR_SERVICE_VERSION,
} from '@opentelemetry/semantic-conventions';
import { ATTR_DEPLOYMENT_ENVIRONMENT_NAME } from '@opentelemetry/semantic-conventions/incubating';
import { SdkConfig } from '../config/config';
import { defaults } from '../constants/defaults';
import { sdkMeta } from '../constants/sdk-meta';
import { Dispatcher } from '../delivery/dispatcher';
import { Diagnostics } from '../foundation/diagnostics';
import { AttributeRedactor } from '../processing/attribute-redactor';
import { OtelMetricExporter } from './otel-metric-exporter';

export class MetricsBridge {
  private provider: MeterProvider | undefined;

  constructor(
    private readonly dispatcher: Dispatcher,
    private readonly config: SdkConfig,
    private readonly diagnostics: Diagnostics,
    private readonly redactor: AttributeRedactor
  ) {}

  setup(): Meter {
    const intervalMs =
      this.config.metrics?.intervalMs ?? defaults.METRICS.INTERVAL_MS;
    const resource = resourceFromAttributes({
      [ATTR_SERVICE_NAME]: this.config.service,
      [ATTR_DEPLOYMENT_ENVIRONMENT_NAME]: this.config.environment,
      ...(this.config.release !== undefined && {
        [ATTR_SERVICE_VERSION]: this.config.release,
      }),
    });
    const reader = new PeriodicExportingMetricReader({
      exporter: new OtelMetricExporter(
        this.dispatcher,
        this.config,
        this.diagnostics,
        this.redactor
      ),
      exportIntervalMillis: intervalMs,
    });
    this.provider = new MeterProvider({ resource, readers: [reader] });
    metrics.setGlobalMeterProvider(this.provider);
    return this.provider.getMeter(sdkMeta.name);
  }

  teardown(): Promise<void> {
    return this.provider?.shutdown() ?? Promise.resolve();
  }
}
