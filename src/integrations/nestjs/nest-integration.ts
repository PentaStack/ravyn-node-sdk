import { Sdk } from '../../sdk';
import { Integration } from '../integration';
import { PentastackExceptionFilter } from './pentastack-exception-filter';

export class NestIntegration implements Integration {
  readonly name = 'nestjs';
  private sdk: Sdk | undefined;
  private readonly exceptionFilter: PentastackExceptionFilter;

  constructor() {
    this.exceptionFilter = new PentastackExceptionFilter(() => this.sdk);
  }

  setup(sdk: Sdk): void {
    this.sdk = sdk;
  }

  teardown(): void {
    this.sdk = undefined;
  }

  getExceptionFilter(): PentastackExceptionFilter {
    return this.exceptionFilter;
  }
}
