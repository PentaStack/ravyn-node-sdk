import { Catch } from '@nestjs/common';
import type { ArgumentsHost, HttpServer } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { guard } from '../../foundation/guard';
import { Sdk } from '../../sdk';

@Catch()
export class RavynExceptionFilter extends BaseExceptionFilter<unknown> {
  constructor(
    private readonly resolveSdk: () => Sdk | undefined,
    applicationRef: HttpServer
  ) {
    super(applicationRef);
  }

  catch(exception: unknown, host: ArgumentsHost): void {
    guard(() => this.resolveSdk()?.captureException(exception));
    super.catch(exception, host);
  }
}
