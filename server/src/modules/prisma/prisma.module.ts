import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from './prisma.service.js';

/** @Global：业务模块无需重复 import，直接注入 PrismaService */
@Global()
@Module({
  providers: [
    {
      provide: PrismaService,
      inject: [ConfigService],
      useFactory: (config: ConfigService) =>
        new PrismaService(config.getOrThrow<string>('databaseUrl')),
    },
  ],
  exports: [PrismaService],
})
export class PrismaModule {}
