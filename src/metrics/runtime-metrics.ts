import { IntervalHistogram, monitorEventLoopDelay } from 'node:perf_hooks';
import { BatchObservableCallback, Meter, Observable } from '@opentelemetry/api';
import { MetricName } from '../constants/metric-name';
import { MetricUnit } from '../constants/metric-unit';

export class RuntimeMetrics {
  private histogram: IntervalHistogram | undefined;
  private callback: BatchObservableCallback | undefined;
  private observables: Observable[] = [];

  constructor(private readonly meter: Meter) {}

  install(): void {
    const histogram = monitorEventLoopDelay({ resolution: 20 });
    histogram.enable();
    this.histogram = histogram;
    const eventLoopLag = this.meter.createObservableGauge(MetricName.EventLoopLag, {
      unit: MetricUnit.Milliseconds,
    });
    const heapUsed = this.meter.createObservableGauge(MetricName.HeapUsed, {
      unit: MetricUnit.Bytes,
    });
    const residentSetSize = this.meter.createObservableGauge(MetricName.ResidentSetSize, {
      unit: MetricUnit.Bytes,
    });
    const cpuTime = this.meter.createObservableGauge(MetricName.CpuTime, {
      unit: MetricUnit.Seconds,
    });
    this.observables = [eventLoopLag, heapUsed, residentSetSize, cpuTime];
    this.callback = (result) => {
      const memory = process.memoryUsage();
      const cpu = process.cpuUsage();
      result.observe(eventLoopLag, histogram.mean / 1_000_000);
      result.observe(heapUsed, memory.heapUsed);
      result.observe(residentSetSize, memory.rss);
      result.observe(cpuTime, (cpu.user + cpu.system) / 1_000_000);
    };
    this.meter.addBatchObservableCallback(this.callback, this.observables);
  }

  dispose(): void {
    if (this.callback !== undefined) {
      this.meter.removeBatchObservableCallback(this.callback, this.observables);
      this.callback = undefined;
    }
    this.histogram?.disable();
    this.histogram = undefined;
  }
}
