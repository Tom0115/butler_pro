import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../generated/prisma-client/client.js';

/**
 * 全系统唯一数据库入口（backend.md 后端约定）。
 * Prisma 7 经 driver adapter（@prisma/adapter-pg）连接，连接串取自配置化的构造参数。
 */
@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleDestroy
{
  constructor(connectionString: string) {
    super({ adapter: new PrismaPg({ connectionString }) });
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
