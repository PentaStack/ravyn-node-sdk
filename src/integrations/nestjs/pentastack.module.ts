import { Module } from '@nestjs/common';
import type { DynamicModule } from '@nestjs/common';
import { APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';
import { NestIntegration } from './nest-integration';

@Module({})
export class PentastackModule {
  static forRoot(integration: NestIntegration): DynamicModule {
    return {
      module: PentastackModule,
      providers: [
        { provide: APP_INTERCEPTOR, useValue: integration.getInterceptor() },
        { provide: APP_FILTER, useValue: integration.getExceptionFilter() },
      ],
    };
  }
}
