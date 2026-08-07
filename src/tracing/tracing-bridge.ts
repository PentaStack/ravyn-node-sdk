import { resourceFromAttributes } from '@opentelemetry/resources';
import {
  BatchSpanProcessor,
  ParentBasedSampler,
  TraceIdRatioBasedSampler,
} from '@opentelemetry/sdk-trace-base';
import { NodeTracerProvider } from '@opentelemetry/sdk-trace-node';
import {
  ATTR_SERVICE_NAME,
  ATTR_SERVICE_VERSION,
} from '@opentelemetry/semantic-conventions';
import { ATTR_DEPLOYMENT_ENVIRONMENT_NAME } from '@opentelemetry/semantic-conventions/incubating';
import { registerInstrumentations } from '@opentelemetry/instrumentation';
import { getNodeAutoInstrumentations } from '@opentelemetry/auto-instrumentations-node';
import { SdkConfig } from '../config/config';
import { Dispatcher } from '../delivery/dispatcher';
import { AttributeRedactor } from '../processing/attribute-redactor';
import { OtelSpanExporter } from './otel-span-exporter';

export class TracingBridge {
  private provider: NodeTracerProvider | undefined;
  private unregister: (() => void) | undefined;

  constructor(
    private readonly dispatcher: Dispatcher,
    private readonly config: SdkConfig,
    private readonly redactor: AttributeRedactor
  ) {}

  setup(): void {
    const ratio = this.config.sampling?.traces ?? 1.0;
    const resource = resourceFromAttributes({
      [ATTR_SERVICE_NAME]: this.config.service,
      [ATTR_DEPLOYMENT_ENVIRONMENT_NAME]: this.config.environment,
      ...(this.config.release !== undefined && {
        [ATTR_SERVICE_VERSION]: this.config.release,
      }),
    });
    this.provider = new NodeTracerProvider({
      resource,
      sampler: new ParentBasedSampler({
        root: new TraceIdRatioBasedSampler(ratio),
      }),
      spanProcessors: [
        new BatchSpanProcessor(
          new OtelSpanExporter(this.dispatcher, this.config, this.redactor)
        ),
      ],
    });
    this.provider.register({ contextManager: null });
    this.unregister = registerInstrumentations({
      instrumentations: getNodeAutoInstrumentations({
        '@opentelemetry/instrumentation-fs': { enabled: false },
        '@opentelemetry/instrumentation-runtime-node': { enabled: false },
        '@opentelemetry/instrumentation-host-metrics': { enabled: false },
        '@opentelemetry/instrumentation-net': { enabled: false },
        '@opentelemetry/instrumentation-dns': { enabled: false },
      }),
      tracerProvider: this.provider,
    });
  }

  teardown(): Promise<void> {
    this.unregister?.();
    this.unregister = undefined;
    return this.provider?.shutdown() ?? Promise.resolve();
  }
}
