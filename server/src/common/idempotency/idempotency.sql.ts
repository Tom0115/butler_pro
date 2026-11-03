import { Prisma } from '../../generated/prisma-client/client.js';
import { REQUEST_TIMEOUT_MS } from '../interceptors/timeout.interceptor.js';

// 幂等占位的两段 SQL（唯一实现：守卫与真库探针共用，列名/条件写两处必漂移）

// pending 占位的租约（秒）：超过即视为「上次请求已死」（超时/进程中断/连接断开），允许同键重试回收
// 取请求超时上界（45s）的 4 倍——租约必须远大于单请求 + 单事务（5s）的耗时上界，否则「原请求其实还活着、只是慢」也会被回收，两个请求同时进业务就是双写；180s 把用户最坏等待从 24h 压到 3min，而要在 45s 超时后再拖 135s 才提交才会撞上，Prisma 的事务超时（P2028）早就掐断了
export const PENDING_LEASE_SECONDS = Math.ceil((REQUEST_TIMEOUT_MS * 4) / 1000);

// 原子占位：命中冲突说明已有记录（不再插入，也不覆盖）
export function pendingOccupancySql(key: string, scope: string): Prisma.Sql {
  return Prisma.sql`
    INSERT INTO idempotency_keys (key, scope, status)
    VALUES (${key}, ${scope}, 'pending')
    ON CONFLICT (scope, key) DO NOTHING
    RETURNING key
  `;
}

// 回收「死掉的处理中」占位，也是同键重试唯一的放行口：只有 pending 且超过租约的行可被覆盖，count>0 的那一路才拿到所有权（UPDATE 的行锁保证并发下只有一个赢家）
export function reclaimStalePendingSql(key: string, scope: string): Prisma.Sql {
  return Prisma.sql`
    UPDATE idempotency_keys
       SET status = 'pending', response = NULL, created_at = now()
     WHERE scope = ${scope} AND key = ${key}
       AND status = 'pending'
       AND created_at < now() - make_interval(secs => ${PENDING_LEASE_SECONDS})
  `;
}
