import { Module } from '@nestjs/common';
import type { DynamicModule } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { NestIntegration } from './nest-integration';

@Module({})
export class RavynModule {
  static forRoot(integration: NestIntegration): DynamicModule {
    return {
      module: RavynModule,
      providers: [{ provide: APP_FILTER, useValue: integration.getExceptionFilter() }],
    };
  }
}
