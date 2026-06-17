import type { Request, Response, NextFunction, ErrorRequestHandler } from 'express';
import { guard } from '../../foundation/guard';
import { Sdk } from '../../sdk';
import { Integration } from '../integration';

export class ExpressIntegration implements Integration {
  readonly name = 'express';
  private sdk: Sdk | undefined;

  setup(sdk: Sdk): void {
    this.sdk = sdk;
  }

  teardown(): void {
    this.sdk = undefined;
  }

  errorHandler(): ErrorRequestHandler {
    return (err: unknown, _req: Request, _res: Response, next: NextFunction): void => {
      guard(() => this.sdk?.captureException(err));
      next(err);
    };
  }
}
