import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { PrismaClient } from '../../generated/prisma-client/client.js';
import { logger } from '../../common/logger/index.js';

// 全系统唯一数据库入口（backend.md）：Prisma 7 经 driver adapter（@prisma/adapter-pg）连接，连接串取自配置化构造参数；会话时区钉死 UTC——Prisma 把 JS Date 序列化成不带偏移的 UTC 墙钟文本，timestamptz 列按会话 TimeZone 解释，会话是 Asia/Shanghai 就整体错 8 小时（实测北京零点写入落库成 UTC 08:00，UI 读回又按 +08 渲染看起来完全正常，只有跨日界 raw 报表暴露），故在连接本身加 startup parameter options: '-c timezone=UTC'（实测裸连接错 -480min、加后偏差 0，与 compose 的 command 同值幂等）；语句超时与事务悬挂保护——PG 默认 statement_timeout=0 与 idle_in_transaction_session_timeout=0，一条卡死查询或一个忘提交的事务会永久占住连接，10 个连接（pg 默认）攒满后整个应用再也拿不到连接且表现为「请求全部挂起」，故下推 statement_timeout=30s 与 idle_in_transaction_session_timeout=60s（两者都远大于 Prisma 交互事务默认 5s，不会误杀正常事务）；连接池自持 + 池指标 + 池错误日志——原实现让 adapter 内部 new pg.Pool，应用侧拿不到池引用，导致 butler_db_pool_* 从未输出（alerts 成死规则）、池 error 事件零日志（偶发查询失败无从归因）、上限写死 10；现在自 new Pool 再交给 PrismaPg（外部池），$poolStats 读 totalCount/idleCount/waitingCount，onPoolError/onConnectionError 落结构化 error 日志（带堆栈便于按指纹聚合），max 来自 DB_POOL_MAX（1~100，默认 10），必须传 disposeExternalPool: true，否则 $disconnect() 只解绑监听器不 pool.end()，进程退出时连接不主动关闭。
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleDestroy {
  private readonly pool: Pool;

  constructor(connectionString: string, poolMax = 10, connectTimeoutMs = 2000) {
    const pool = new Pool({
      connectionString,
      max: poolMax,
      // 取连接排队上限（2026-11-03）：pg 默认 0 = 无限等。池被长事务占满时请求会一直排队，
      // 这段时间连 SQL 都没发出去（statement_timeout 管不着），表现为「整站卡住、日志一片安静」。
      // 到点拿不到连接就抛「timeout exceeded when trying to connect」，由过滤器翻成可重试的业务码（见 prisma-codes.isPoolConnectTimeout）
      connectionTimeoutMillis: connectTimeoutMs,
      options:
        '-c timezone=UTC -c statement_timeout=30000 -c idle_in_transaction_session_timeout=60000',
    });
    super({
      adapter: new PrismaPg(pool, {
        // 外部池由本类持有：adapter 释放时必须真的 end()，否则优雅停机不断连接
        disposeExternalPool: true,
        // 空闲连接被服务端/网络切断：adapter 自身只 debug 日志，这里必须显式落库外日志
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

  // 连接池实时压力（供 /api/metrics 的 gauge 采集）：waiting > 0 表示有请求在排队等连接——这就是「池要被打满」的最早信号，alerts.yml 的 ButlerDbPoolExhausted 正是看这个值。
  $poolStats(): { total: number; idle: number; waiting: number } {
    return {
      total: this.pool.totalCount,
      idle: this.pool.idleCount,
      waiting: this.pool.waitingCount,
    };
  }

  // 启动自检：会话时区必须是 UTC，否则 fail-fast（静默偏移比启动失败危险得多）
  async assertSessionTimezone(): Promise<void> {
    const [{ tz }] = await this.$queryRaw<Array<{ tz: string }>>`
      SELECT current_setting('TimeZone') AS tz`;
    if (tz !== 'Etc/UTC' && tz !== 'UTC') {
      throw new Error(
        `启动失败：数据库会话时区为 ${tz}，必须为 UTC。` +
          '否则 Prisma 的 Date 参数（不带偏移的 UTC 墙钟）会被按会话时区解释，整体偏移数小时且不报错。',
      );
    }
    // 顺带确认超时保护真的生效（startup parameter 可能被服务端配置覆盖）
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
    // disposeExternalPool: true → adapter 在这里对自建池执行 pool.end()
    await this.$disconnect();
  }
}
