import { context, trace } from '@opentelemetry/api';
import type { CallHandler, ExecutionContext, NestInterceptor } from '@nestjs/common';
import { Observable } from 'rxjs';
import { guard } from '../../foundation/guard';
import { Randomness } from '../../foundation/randomness';
import { createRequestSpanContext } from '../request-span-context';

export class PentastackInterceptor implements NestInterceptor {
  constructor(private readonly randomness: Randomness) {}

  intercept(_executionContext: ExecutionContext, next: CallHandler): Observable<unknown> {
    const ctx = guard(() =>
      trace.setSpanContext(context.active(), createRequestSpanContext(this.randomness))
    );
    if (ctx === undefined) {
      return next.handle();
    }
    return new Observable<unknown>((subscriber) => {
      context.with(ctx, () => next.handle().subscribe(subscriber));
    });
  }
}
