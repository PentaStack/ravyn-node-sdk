import { Attributes, HrTime, ValueType } from '@opentelemetry/api';
import { emptyResource } from '@opentelemetry/resources';
import {
  AggregationTemporality,
  DataPoint,
  DataPointType,
  GaugeMetricData,
  HistogramMetricData,
  MetricData,
  ResourceMetrics,
  SumMetricData,
} from '@opentelemetry/sdk-metrics';

interface PointSpec {
  value: number;
  attributes?: Attributes;
  endTime?: HrTime;
}

function toDataPoints(points: PointSpec[]): DataPoint<number>[] {
  return points.map((point) => ({
    startTime: [0, 0],
    endTime: point.endTime ?? [0, 0],
    attributes: point.attributes ?? {},
    value: point.value,
  }));
}

export function gauge(name: string, unit: string, points: PointSpec[]): GaugeMetricData {
  return {
    descriptor: { name, description: '', unit, valueType: ValueType.DOUBLE },
    aggregationTemporality: AggregationTemporality.CUMULATIVE,
    dataPointType: DataPointType.GAUGE,
    dataPoints: toDataPoints(points),
  };
}

export function sum(name: string, unit: string, points: PointSpec[]): SumMetricData {
  return {
    descriptor: { name, description: '', unit, valueType: ValueType.DOUBLE },
    aggregationTemporality: AggregationTemporality.CUMULATIVE,
    dataPointType: DataPointType.SUM,
    dataPoints: toDataPoints(points),
    isMonotonic: true,
  };
}

export function histogram(name: string): HistogramMetricData {
  return {
    descriptor: { name, description: '', unit: '', valueType: ValueType.DOUBLE },
    aggregationTemporality: AggregationTemporality.CUMULATIVE,
    dataPointType: DataPointType.HISTOGRAM,
    dataPoints: [
      {
        startTime: [0, 0],
        endTime: [0, 0],
        attributes: {},
        value: { buckets: { boundaries: [], counts: [0] }, count: 0 },
      },
    ],
  };
}

export function makeResourceMetrics(metrics: MetricData[]): ResourceMetrics {
  return {
    resource: emptyResource(),
    scopeMetrics: [{ scope: { name: 'test' }, metrics }],
  };
}
