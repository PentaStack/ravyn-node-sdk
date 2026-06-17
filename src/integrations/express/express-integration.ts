import { context, trace } from '@opentelemetry/api';
import type { Request, Response, NextFunction, RequestHandler, ErrorRequestHandler } from 'express';
import { guard } from '../../foundation/guard';
import { Randomness } from '../../foundation/randomness';
import { Sdk } from '../../sdk';
import { Integration } from '../integration';
import { createRequestSpanContext } from '../request-span-context';

export class ExpressIntegration implements Integration {
  readonly name = 'express';
  private sdk: Sdk | undefined;

  constructor(private readonly randomness: Randomness) {}

  setup(sdk: Sdk): void {
    this.sdk = sdk;
  }

  teardown(): void {
    this.sdk = undefined;
  }

  middleware(): RequestHandler {
    return (_req: Request, _res: Response, next: NextFunction): void => {
      const ctx = guard(() =>
        trace.setSpanContext(context.active(), createRequestSpanContext(this.randomness))
      );
      if (ctx === undefined) {
        next();
        return;
      }
      context.with(ctx, next);
    };
  }

  errorHandler(): ErrorRequestHandler {
    return (err: unknown, _req: Request, _res: Response, next: NextFunction): void => {
      guard(() => this.sdk?.captureException(err));
      next(err);
    };
  }
}
