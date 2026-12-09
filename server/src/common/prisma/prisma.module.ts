import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from './prisma.service.js';

@Global()
@Module({
  providers: [
    {
      provide: PrismaService,
      inject: [ConfigService],
      useFactory: (config: ConfigService) =>
        new PrismaService({
          connectionString: config.getOrThrow<string>('databaseUrl'),
          poolMax: config.getOrThrow<number>('dbPoolMax'),
          connectTimeoutMs: config.getOrThrow<number>('dbConnectTimeoutMs'),
        }),
    },
  ],
  exports: [PrismaService],
})
export class PrismaModule {}
