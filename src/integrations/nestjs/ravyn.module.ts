import { Module } from '@nestjs/common';
import type { DynamicModule } from '@nestjs/common';
import { APP_FILTER, HttpAdapterHost } from '@nestjs/core';
import { NestIntegration } from './nest-integration';

@Module({})
export class RavynModule {
  static forRoot(integration: NestIntegration): DynamicModule {
    return {
      module: RavynModule,
      providers: [
        {
          provide: APP_FILTER,
          useFactory: (adapterHost: HttpAdapterHost) =>
            integration.createExceptionFilter(adapterHost.httpAdapter),
          inject: [HttpAdapterHost],
        },
      ],
    };
  }
}
