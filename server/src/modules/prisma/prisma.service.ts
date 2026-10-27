import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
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
 *
 * **语句超时与事务悬挂保护（2026-10-21 审计加固）**：
 * PG 默认 `statement_timeout = 0`（无限）与 `idle_in_transaction_session_timeout = 0`
 * ——一条卡死的查询或一个忘记提交的事务会**永久占住连接**，而连接池只有 10 个
 * （pg 默认），攒够 10 个这类连接，整个应用就再也拿不到连接了（且表现为"请求全部
 * 挂起"而不是报错，最难排查）。用 startup parameter 下推到**每条连接**：
 * - `statement_timeout=30s`：单条语句上限。正常查询毫秒级，30s 已远超任何合理业务。
 * - `idle_in_transaction_session_timeout=60s`：事务内空闲上限。代码里的事务都是
 *   毫秒级完成，60s 空闲只可能是"忘了提交"或连接泄漏，此时让 PG 主动断开比占着更安全。
 * 两者都远大于 Prisma 交互式事务的默认 timeout(5s)，不会误杀正常事务。
 *
 * **连接池自持 + 池指标 + 池错误日志（2026-10-27 审计修复）**：
 * 原实现 `new PrismaPg({ connectionString })` 让 adapter 在内部 `new pg.Pool(...)`，
 * 应用侧**拿不到池引用**，于是三件本该存在的能力全缺：
 * 1. `/api/metrics` 的 `butler_db_pool_*` 从未输出（读的是不存在的 `$poolStats`）——
 *    直接导致 alerts.yml 里 `ButlerDbPoolExhausted` / `ButlerDbPoolNearFull` 是死规则；
 * 2. 池的 `'error'` 事件（DB 重启/网络闪断/空闲连接被服务端切断）**零日志**：
 *    adapter 只把它转给 `options.onPoolError`，不传就静默丢弃。这类故障表现为
 *    "偶发查询失败但重启就好"，没有日志时无从归因；
 * 3. 上限写死 pg 默认 10，容量只能改代码。
 *
 * 现在由本类自己 `new Pool(...)` 再交给 `PrismaPg`（外部池），因此：
 * - `$poolStats()` 读 `totalCount/idleCount/waitingCount`，真实反映池压；
 * - `onPoolError` / `onConnectionError` 落结构化 error 日志（带堆栈，便于按指纹聚合）；
 * - `max` 来自 `DB_POOL_MAX`（configuration.ts 校验 1~100，默认 10）。
 * **必须传 `disposeExternalPool: true`**：否则 `$disconnect()` 只解绑监听器、
 * 不 `pool.end()`，进程退出时连接不主动关闭（优雅停机等于没做）。
 */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleDestroy {
  private readonly pool: Pool;

  constructor(connectionString: string, poolMax = 10) {
    const pool = new Pool({
      connectionString,
      max: poolMax,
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

  /**
   * 连接池实时压力（供 /api/metrics 的 gauge 采集）。
   * waiting > 0 表示有请求在排队等连接——这就是「池要被打满」的最早信号，
   * alerts.yml 的 ButlerDbPoolExhausted 正是看这个值。
   */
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
      `DB session timezone = ${tz}；statement_timeout = ${stmt}；idle_in_transaction = ${idle}；pool max = ${this.pool.options.max ?? 'default'}`,
    );
  }

  async onModuleDestroy() {
    // disposeExternalPool: true → adapter 在这里对自建池执行 pool.end()
    await this.$disconnect();
  }
}
