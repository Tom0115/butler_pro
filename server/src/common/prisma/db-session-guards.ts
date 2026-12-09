export const DB_STATEMENT_TIMEOUT_MS = 30_000;
export const DB_IDLE_IN_TX_TIMEOUT_MS = 60_000;

export function assertSessionTimezoneUtc(tz: string): void {
  if (tz !== 'Etc/UTC' && tz !== 'UTC') {
    throw new Error(
      `启动失败：数据库会话时区为 ${tz}，必须为 UTC。` +
        '否则 Prisma 的 Date 参数（不带偏移的 UTC 墙钟）会被按会话时区解释，整体偏移数小时且不报错。',
    );
  }
}

export function assertSessionTimeoutGuards(
  stmtTimeoutMs: string,
  idleInTxTimeoutMs: string,
): void {
  if (Number(stmtTimeoutMs) === 0 || Number(idleInTxTimeoutMs) === 0) {
    throw new Error(
      `启动失败：语句超时保护未生效（statement_timeout=${stmtTimeoutMs}, idle_in_transaction_session_timeout=${idleInTxTimeoutMs}）。` +
        '为 0 表示无限等待——一条卡死的查询或悬挂事务会永久占住连接池（默认仅 10 个），' +
        '最终整个应用拿不到连接且不报错。请检查连接串的 options 参数是否被服务端配置覆盖。',
    );
  }
}
