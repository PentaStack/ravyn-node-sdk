import { ExportResult, ExportResultCode } from '@opentelemetry/core';
import {
  DataPoint,
  DataPointType,
  GaugeMetricData,
  PushMetricExporter,
  ResourceMetrics,
  SumMetricData,
} from '@opentelemetry/sdk-metrics';
import { SdkConfig } from '../config/config';
import { Dispatcher } from '../delivery/dispatcher';
import { Diagnostics } from '../foundation/diagnostics';
import { hrTimeToMs } from '../foundation/hr-time-to-ms';
import { EventContext } from '../model/event-context';
import { MetricRecord } from '../model/metric-record';
import { AttributeRedactor } from '../processing/attribute-redactor';

export class OtelMetricExporter implements PushMetricExporter {
  constructor(
    private readonly dispatcher: Dispatcher,
    private readonly config: SdkConfig,
    private readonly diagnostics: Diagnostics,
    private readonly redactor: AttributeRedactor
  ) {}

  export(
    metrics: ResourceMetrics,
    resultCallback: (result: ExportResult) => void
  ): void {
    try {
      for (const scope of metrics.scopeMetrics) {
        for (const metric of scope.metrics) {
          if (
            metric.dataPointType === DataPointType.GAUGE ||
            metric.dataPointType === DataPointType.SUM
          ) {
            for (const point of metric.dataPoints) {
              this.dispatcher.enqueue(this.toMetricRecord(metric, point));
            }
          } else {
            this.diagnostics.warn(
              `dropping unsupported metric ${metric.descriptor.name} (${DataPointType[metric.dataPointType]})`
            );
          }
        }
      }
      resultCallback({ code: ExportResultCode.SUCCESS });
    } catch {
      resultCallback({ code: ExportResultCode.FAILED });
    }
  }

  forceFlush(): Promise<void> {
    return Promise.resolve();
  }

  shutdown(): Promise<void> {
    return Promise.resolve();
  }

  private toMetricRecord(
    metric: GaugeMetricData | SumMetricData,
    point: DataPoint<number>
  ): MetricRecord {
    const context: EventContext = Object.freeze({
      service: this.config.service,
      environment: this.config.environment,
      ...(this.config.release !== undefined && {
        release: this.config.release,
      }),
    });
    return Object.freeze({
      kind: 'metric',
      timestamp: hrTimeToMs(point.endTime),
      context,
      name: metric.descriptor.name,
      ...(metric.descriptor.unit !== '' && { unit: metric.descriptor.unit }),
      value: point.value,
      attributes: this.redactor.redact(point.attributes),
    });
  }
}
