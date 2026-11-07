import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { PrismaClient } from '../../generated/prisma-client/client.js';
import { logger } from '../../common/logger/index.js';


@Injectable()
export class PrismaService extends PrismaClient implements OnModuleDestroy {
  private readonly pool: Pool;

  constructor(connectionString: string, poolMax = 10, connectTimeoutMs = 2000) {
    const pool = new Pool({
      connectionString,
      max: poolMax,



      connectionTimeoutMillis: connectTimeoutMs,
      options:
        '-c timezone=UTC -c statement_timeout=30000 -c idle_in_transaction_session_timeout=60000',
    });
    super({
      adapter: new PrismaPg(pool, {

        disposeExternalPool: true,

        onPoolError: (err) => {
          logger.error('数据库连接池错误（空闲连接被中断，Prisma 会在下次查询时重连）', {
            err,
          });
        },
        onConnectionError: (err) => {
          logger.error('数据库连接错误（连接已不可用）', { err });
        },
      }),
    });
    this.pool = pool;
  }


  $poolStats(): { total: number; idle: number; waiting: number } {
    return {
      total: this.pool.totalCount,
      idle: this.pool.idleCount,
      waiting: this.pool.waitingCount,
    };
  }


  async assertSessionTimezone(): Promise<void> {
    const [{ tz }] = await this.$queryRaw<Array<{ tz: string }>>`
      SELECT current_setting('TimeZone') AS tz`;
    if (tz !== 'Etc/UTC' && tz !== 'UTC') {
      throw new Error(
        `启动失败：数据库会话时区为 ${tz}，必须为 UTC。` +
          '否则 Prisma 的 Date 参数（不带偏移的 UTC 墙钟）会被按会话时区解释，整体偏移数小时且不报错。',
      );
    }

    const [{ stmt, idle }] = await this.$queryRaw<
      Array<{ stmt: string; idle: string }>
    >`
      SELECT current_setting('statement_timeout') AS stmt,
             current_setting('idle_in_transaction_session_timeout') AS idle`;
    if (Number(stmt) === 0 || Number(idle) === 0) {
      throw new Error(
        `启动失败：语句超时保护未生效（statement_timeout=${stmt}, idle_in_transaction_session_timeout=${idle}）。` +
          '为 0 表示无限等待——一条卡死的查询或悬挂事务会永久占住连接池（默认仅 10 个），' +
          '最终整个应用拿不到连接且不报错。请检查连接串的 options 参数是否被服务端配置覆盖。',
      );
    }
    logger.info(
      `DB session timezone = ${tz}；statement_timeout = ${stmt}；idle_in_transaction = ${idle}；pool max = ${this.pool.options.max ?? 'default'}；connect timeout = ${this.pool.options.connectionTimeoutMillis ?? 0}ms（0 表示无限等）`,
    );
  }

  async onModuleDestroy() {

    await this.$disconnect();
  }
}
