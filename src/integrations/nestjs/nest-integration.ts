import { Randomness } from '../../foundation/randomness';
import { Sdk } from '../../sdk';
import { Integration } from '../integration';
import { PentastackExceptionFilter } from './pentastack-exception-filter';
import { PentastackInterceptor } from './pentastack-interceptor';

export class NestIntegration implements Integration {
  readonly name = 'nestjs';
  private sdk: Sdk | undefined;
  private readonly interceptor: PentastackInterceptor;
  private readonly exceptionFilter: PentastackExceptionFilter;

  constructor(private readonly randomness: Randomness) {
    this.interceptor = new PentastackInterceptor(this.randomness);
    this.exceptionFilter = new PentastackExceptionFilter(() => this.sdk);
  }

  setup(sdk: Sdk): void {
    this.sdk = sdk;
  }

  teardown(): void {
    this.sdk = undefined;
  }

  getInterceptor(): PentastackInterceptor {
    return this.interceptor;
  }

  getExceptionFilter(): PentastackExceptionFilter {
    return this.exceptionFilter;
  }
}
