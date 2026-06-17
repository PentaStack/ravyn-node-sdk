import { Catch } from '@nestjs/common';
import type { ArgumentsHost, ExceptionFilter } from '@nestjs/common';
import { guard } from '../../foundation/guard';
import { Sdk } from '../../sdk';

@Catch()
export class PentastackExceptionFilter implements ExceptionFilter {
  constructor(private readonly resolveSdk: () => Sdk | undefined) {}

  catch(exception: unknown, _host: ArgumentsHost): void {
    guard(() => this.resolveSdk()?.captureException(exception));
    throw exception;
  }
}
