export interface EventContext {
  service: string;
  environment: string;
  release?: string;
  traceId?: string;
  spanId?: string;
  parentSpanId?: string;
}
