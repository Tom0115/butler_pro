import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { PrismaClient } from '../../generated/prisma-client/client.js';
import { logger } from '../logger/logger.js';
import {
  assertSessionTimezoneUtc,
  assertSessionTimeoutGuards,
  DB_IDLE_IN_TX_TIMEOUT_MS,
  DB_STATEMENT_TIMEOUT_MS,
} from './db-session-guards.js';

export interface PrismaServiceConfig {
  connectionString: string;
  poolMax?: number;
  connectTimeoutMs?: number;
}

const DEFAULT_POOL_MAX = 10;
const DEFAULT_CONNECT_TIMEOUT_MS = 2000;

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleDestroy {
  private readonly poolMax: number;
  private readonly connectTimeoutMs: number;

  constructor(config: PrismaServiceConfig) {
    const poolMax = config.poolMax ?? DEFAULT_POOL_MAX;
    const connectTimeoutMs = config.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS;
    const pool = new Pool({
      connectionString: config.connectionString,
      max: poolMax,
      connectionTimeoutMillis: connectTimeoutMs,
      options:
        '-c timezone=UTC ' +
        `-c statement_timeout=${DB_STATEMENT_TIMEOUT_MS} ` +
        `-c idle_in_transaction_session_timeout=${DB_IDLE_IN_TX_TIMEOUT_MS}`,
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
    this.poolMax = poolMax;
    this.connectTimeoutMs = connectTimeoutMs;
  }

  async assertSessionInvariants(): Promise<void> {
    const [{ tz }] = await this.$queryRaw<Array<{ tz: string }>>`
      SELECT current_setting('TimeZone') AS tz`;
    assertSessionTimezoneUtc(tz);

    const [{ stmt, idle }] = await this.$queryRaw<
      Array<{ stmt: string; idle: string }>
    >`
      SELECT current_setting('statement_timeout') AS stmt,
             current_setting('idle_in_transaction_session_timeout') AS idle`;
    assertSessionTimeoutGuards(stmt, idle);

    logger.info(
      `DB session timezone = ${tz}；statement_timeout = ${stmt}；idle_in_transaction = ${idle}；` +
        `pool max = ${this.poolMax}；connect timeout = ${this.connectTimeoutMs}ms（0 表示无限等）`,
    );
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
