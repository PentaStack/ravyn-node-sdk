import { Sdk } from '../../sdk';
import { Integration } from '../integration';
import { RavynExceptionFilter } from './ravyn-exception-filter';

export class NestIntegration implements Integration {
  readonly name = 'nestjs';
  private sdk: Sdk | undefined;
  private readonly exceptionFilter: RavynExceptionFilter;

  constructor() {
    this.exceptionFilter = new RavynExceptionFilter(() => this.sdk);
  }

  setup(sdk: Sdk): void {
    this.sdk = sdk;
  }

  teardown(): void {
    this.sdk = undefined;
  }

  getExceptionFilter(): RavynExceptionFilter {
    return this.exceptionFilter;
  }
}
