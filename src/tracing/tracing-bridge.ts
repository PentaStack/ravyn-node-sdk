import { resourceFromAttributes } from '@opentelemetry/resources';
import {
  BatchSpanProcessor,
  TraceIdRatioBasedSampler,
} from '@opentelemetry/sdk-trace-base';
import { NodeTracerProvider } from '@opentelemetry/sdk-trace-node';
import {
  SEMRESATTRS_DEPLOYMENT_ENVIRONMENT,
  SEMRESATTRS_SERVICE_NAME,
  SEMRESATTRS_SERVICE_VERSION,
} from '@opentelemetry/semantic-conventions';
import { SdkConfig } from '../config/config';
import { Dispatcher } from '../delivery/dispatcher';
import { OtelSpanExporter } from './otel-span-exporter';

export class TracingBridge {
  private provider: NodeTracerProvider | undefined;

  constructor(
    private readonly dispatcher: Dispatcher,
    private readonly config: SdkConfig
  ) {}

  setup(): void {
    const ratio = this.config.sampling?.traces ?? 1.0;
    const resource = resourceFromAttributes({
      [SEMRESATTRS_SERVICE_NAME]: this.config.service,
      [SEMRESATTRS_DEPLOYMENT_ENVIRONMENT]: this.config.environment,
      ...(this.config.release !== undefined && {
        [SEMRESATTRS_SERVICE_VERSION]: this.config.release,
      }),
    });
    this.provider = new NodeTracerProvider({
      resource,
      sampler: new TraceIdRatioBasedSampler(ratio),
      spanProcessors: [
        new BatchSpanProcessor(new OtelSpanExporter(this.dispatcher, this.config)),
      ],
    });
    this.provider.register();
  }

  teardown(): Promise<void> {
    return this.provider?.shutdown() ?? Promise.resolve();
  }
}
