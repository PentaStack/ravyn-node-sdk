import type { HttpServer } from '@nestjs/common';
import { Sdk } from '../../sdk';
import { Integration } from '../integration';
import { RavynExceptionFilter } from './ravyn-exception-filter';

export class NestIntegration implements Integration {
  readonly name = 'nestjs';
  private sdk: Sdk | undefined;

  setup(sdk: Sdk): void {
    this.sdk = sdk;
  }

  teardown(): void {
    this.sdk = undefined;
  }

  createExceptionFilter(applicationRef: HttpServer): RavynExceptionFilter {
    return new RavynExceptionFilter(() => this.sdk, applicationRef);
  }
}
