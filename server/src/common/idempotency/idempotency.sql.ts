import { Prisma } from '../../generated/prisma-client/client.js';
import { REQUEST_TIMEOUT_MS } from '../interceptors/timeout.interceptor.js';

// 幂等占位的两段 SQL（唯一实现：守卫与真库探针共用，列名/条件写两处必漂移）

// pending 占位的租约（秒）：超过即视为「上次请求已死」（超时/进程中断/连接断开），允许同键重试回收
// 取请求超时上界（45s）的 4 倍——租约必须远大于单请求 + 单事务（5s）的耗时上界，否则「原请求其实还活着、只是慢」也会被回收，两个请求同时进业务就是双写；180s 把用户最坏等待从 24h 压到 3min，而要在 45s 超时后再拖 135s 才提交才会撞上，Prisma 的事务超时（P2028）早就掐断了
export const PENDING_LEASE_SECONDS = Math.ceil((REQUEST_TIMEOUT_MS * 4) / 1000);

// 原子占位：命中冲突说明已有记录（不再插入，也不覆盖）；request_hash 随占位一起写入，供「回收」与「回放」判定内容是否变过
export function pendingOccupancySql(
  key: string,
  scope: string,
  requestHash: string,
): Prisma.Sql {
  return Prisma.sql`
    INSERT INTO idempotency_keys (key, scope, request_hash, status)
    VALUES (${key}, ${scope}, ${requestHash}, 'pending')
    ON CONFLICT (scope, key) DO NOTHING
    RETURNING key
  `;
}

// 回收「死掉的处理中」占位，也是同键重试唯一的放行口：只有 pending 且超过租约的行可被覆盖，count>0 的那一路才拿到所有权（UPDATE 的行锁保证并发下只有一个赢家）。
// 内容必须与上次一致才许回收（2026-11-03）：租约只证明「上次那条请求死了」，不证明「它是同一份内容」——
// 用户改了字段再用同一个键重提，回收后就是整笔重跑，会建出第二条近似重复档案。request_hash IS NULL 是加列前的历史行，无从追溯，按旧行为放行。
export function reclaimStalePendingSql(
  key: string,
  scope: string,
  requestHash: string,
): Prisma.Sql {
  return Prisma.sql`
    UPDATE idempotency_keys
       SET status = 'pending', response = NULL, request_hash = ${requestHash}, created_at = now()
     WHERE scope = ${scope} AND key = ${key}
       AND status = 'pending'
       AND created_at < now() - make_interval(secs => ${PENDING_LEASE_SECONDS})
       AND (request_hash IS NULL OR request_hash = ${requestHash})
  `;
}
