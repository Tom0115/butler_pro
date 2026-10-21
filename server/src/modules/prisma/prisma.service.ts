import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../generated/prisma-client/client.js';
import { logger } from '../../common/logger/index.js';

/**
 * 全系统唯一数据库入口（backend.md 后端约定）。
 * Prisma 7 经 driver adapter（@prisma/adapter-pg）连接，连接串取自配置化的构造参数。
 *
 * **会话时区钉死 UTC（2026-10-21 审计加固，坑 73）**：
 * Prisma 把 JS Date 序列化成**不带偏移的 UTC 墙钟文本**，timestamptz 列收到裸文本时按
 * **会话 TimeZone** 解释——会话是 Asia/Shanghai 就整体错 8 小时（真库实测：北京零点写入
 * 落库成 UTC 08:00）。此前唯一防线是 compose 的 `-c timezone=Etc/UTC`，那是部署配置，
 * 托管 PG / 恢复演练库 / 手工起的实例都不带；而错 8 小时在 UI 上「看起来完全正常」
 * （读回时 formatDateTime 又按 +08 渲染回来），只有跨日界的 raw 报表才暴露。
 *
 * 因此在**连接本身**再钉一层：pg 的 startup parameter `options: '-c timezone=UTC'`。
 * 已实测：服务端默认时区为 Asia/Shanghai 时，裸连接错 -480min，加该参数后偏差 0；
 * 与 compose 的 command 参数互不冲突（同值时幂等），属于纵深防御而非替代。
 */
@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleDestroy
{
  constructor(connectionString: string) {
    super({
      adapter: new PrismaPg({ connectionString, options: '-c timezone=UTC' }),
    });
  }

  /** 启动自检：会话时区必须是 UTC，否则 fail-fast（静默偏移比启动失败危险得多） */
  async assertSessionTimezone(): Promise<void> {
    const [{ tz }] = await this.$queryRaw<Array<{ tz: string }>>`
      SELECT current_setting('TimeZone') AS tz`;
    if (tz !== 'Etc/UTC' && tz !== 'UTC') {
      throw new Error(
        `启动失败：数据库会话时区为 ${tz}，必须为 UTC。` +
          '否则 Prisma 的 Date 参数（不带偏移的 UTC 墙钟）会被按会话时区解释，整体偏移数小时且不报错。',
      );
    }
    logger.info(`DB session timezone = ${tz}`);
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
