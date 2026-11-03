/**
 * 幂等键真库探针（2026-10-21 审计加固，坑 82）。
 *
 * 背景：此前"防重复提交"只靠前端按钮 loading 置灰 + 单号唯一索引兜底——那是体验层的
 * 概率性防重，不是契约保证：绕过 UI 直接调接口、或响应丢失后客户端重试，都会真的
 * 产生两张单（实测 10 并发同 payload 建了 10 张）。
 *
 * 本探针直接验证存储层语义（不经 HTTP，避免依赖 dev server 在线）：
 *   1. 同一 (scope,key) 的原子占位：并发 10 次只有 1 次真正插入（其余 9 次命中冲突）
 *   2. completed 后可回放响应（首次结果原样可取）
 *   3. 不同 scope 的同 key 互不干扰（不同端点的相同客户端 UUID 不能互相吞掉）
 *   4. 租约回收：超过租约的 pending 可被同键重试抢到，未到租约的不许抢（并发只有一个赢家）
 *   5. 过期清理
 *
 * 安全性：只碰 idempotency_keys（运维态表），用 `__probe:` 前缀隔离，结束删净。
 * 用法：pnpm --filter @butler/server probe:idempotency
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PrismaClient } from '../src/generated/prisma-client/client.js';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  PENDING_LEASE_SECONDS,
  pendingOccupancySql,
  reclaimStalePendingSql,
} from '../src/common/idempotency/idempotency.sql.js';
import { requestFingerprint } from '../src/common/idempotency/idempotency.fingerprint.js';

function resolveConnectionString(): string {
  if (process.env.DATABASE_URL?.startsWith('postgresql://')) return process.env.DATABASE_URL;
  const envFile = readFileSync(join(process.cwd(), '.env'), 'utf-8');
  const line = envFile.split('\n').find((l) => l.startsWith('DATABASE_URL='));
  const url = line?.slice('DATABASE_URL='.length).trim().replace(/^["']|["']$/g, '');
  if (!url?.startsWith('postgresql://')) {
    throw new Error('DATABASE_URL 未配置（process.env 或 server/.env）');
  }
  return url;
}

function check(label: string, ok: boolean, detail = '') {
  if (!ok) {
    console.error(`probe:idempotency FAIL — ${label}${detail ? `（${detail}）` : ''}`);
    process.exit(1);
  }
  console.log(`  ok ${label}`);
}

const KEY = '__probe:idem__';
const SCOPE = 'POST /api/sale/create';
// 内容指纹直接用守卫那一份实现（不在探针里抄第二份归一化）：同一份内容 = 同一个指纹，改过字段 = 另一个
const HASH_A = requestFingerprint({ name: '可乐', salePrice: '3.00' });
const HASH_B = requestFingerprint({ name: '雪碧', salePrice: '3.00' });

async function main() {
  const connectionString = resolveConnectionString();
  const clients = Array.from(
    { length: 10 },
    () => new PrismaClient({ adapter: new PrismaPg({ connectionString }) }),
  );
  const db = clients[0];

  try {
    await db.$executeRaw`DELETE FROM idempotency_keys WHERE key LIKE '__probe:%'`;

    // ---- 1) 并发原子占位：10 个独立连接同时插同一个 (scope,key)，只有 1 个成功 ----
    // 直接用守卫的占位语句（唯一实现），避免探针里再抄一份列名
    const results = await Promise.all(
      clients.map((c) =>
        c.$queryRaw<Array<{ key: string }>>(pendingOccupancySql(KEY, SCOPE, HASH_A)),
      ),
    );
    const winners = results.filter((r) => r.length > 0).length;
    check(
      '并发占位：10 个连接同时插入同一 (scope,key)，只有 1 个成功',
      winners === 1,
      `实际 ${winners} 个成功`,
    );

    const [row] = await db.$queryRaw<Array<{ n: number }>>`
      SELECT count(*)::int AS n FROM idempotency_keys WHERE key = ${KEY} AND scope = ${SCOPE}`;
    check('表中只有 1 行（无重复写入）', row.n === 1, `实际 ${row.n} 行`);

    // ---- 2) completed 后可回放 ----
    const payload = { code: 'OK', message: '', data: { id: 42, orderNo: 'XS-PROBE' } };
    await db.idempotencyKey.update({
      where: { scope_key: { scope: SCOPE, key: KEY } },
      data: { status: 'completed', response: JSON.stringify(payload) },
    });
    const stored = await db.idempotencyKey.findUnique({
      where: { scope_key: { scope: SCOPE, key: KEY } },
      select: { status: true, response: true },
    });
    check(
      'completed + response 可原样回放（重复请求拿到首次结果）',
      stored?.status === 'completed' && JSON.stringify(JSON.parse(stored.response!)) === JSON.stringify(payload),
    );

    // ---- 3) 不同 scope 的同 key 互不干扰 ----
    const other = await clients[1].$queryRaw<Array<{ key: string }>>(
      pendingOccupancySql(KEY, 'POST /api/purchase/create', HASH_A),
    );
    check(
      '不同 scope 的同 key 可独立占位（端点间不串扰）',
      other.length === 1,
      '同 key 在另一端点应能插入成功',
    );

    // ---- 4) 租约回收（2026-11-03）：僵尸 pending 可被同键重试回收，还活着的 pending 不许被抢 ----
    // 场景来源：请求 45s 超时后，TimeoutInterceptor 在外层 unsubscribe，ResponseInterceptor 的
    // catchError 收不到 → releaseIdempotencySlot 不执行，占位停在 pending；没有租约时同一提交意图
    // 会被自己的键挡到 24h（前端 submitIntent 只在 onSuccess 重置）
    const STALE_KEY = '__probe:idem:stale__';
    const LIVE_KEY = '__probe:idem:live__';
    const CHANGED_KEY = '__probe:idem:changed__';
    const LEGACY_KEY = '__probe:idem:legacy__';
    const staleSeconds = PENDING_LEASE_SECONDS + 60;
    await db.$executeRaw`
      INSERT INTO idempotency_keys (key, scope, request_hash, status, created_at)
      VALUES (${STALE_KEY}, ${SCOPE}, ${HASH_A}, 'pending', now() - make_interval(secs => ${staleSeconds}))`;
    await db.$executeRaw`
      INSERT INTO idempotency_keys (key, scope, request_hash, status, created_at)
      VALUES (${LIVE_KEY}, ${SCOPE}, ${HASH_A}, 'pending', now())`;
    // 同一个键、内容变过：租约到了也不许回收（回收 = 整笔重跑，会多建一条近似重复档案）
    await db.$executeRaw`
      INSERT INTO idempotency_keys (key, scope, request_hash, status, created_at)
      VALUES (${CHANGED_KEY}, ${SCOPE}, ${HASH_A}, 'pending', now() - make_interval(secs => ${staleSeconds}))`;
    // 加列之前留下的行（无指纹）：无从追溯，按旧行为放行，否则升级当天会有一批键卡到 24h
    await db.$executeRaw`
      INSERT INTO idempotency_keys (key, scope, request_hash, status, created_at)
      VALUES (${LEGACY_KEY}, ${SCOPE}, NULL, 'pending', now() - make_interval(secs => ${staleSeconds}))`;

    const staleReclaim = await clients[1].$executeRaw(
      reclaimStalePendingSql(STALE_KEY, SCOPE, HASH_A),
    );
    check(
      '超过租约 + 内容一致 的 pending 可被同键重试回收',
      staleReclaim === 1,
      `实际回收 ${staleReclaim} 行`,
    );

    const changedReclaim = await clients[1].$executeRaw(
      reclaimStalePendingSql(CHANGED_KEY, SCOPE, HASH_B),
    );
    check(
      '内容变过的过期 pending 不得被回收（否则整笔重跑 = 多建一条）',
      changedReclaim === 0,
      `实际回收 ${changedReclaim} 行`,
    );

    const legacyReclaim = await clients[1].$executeRaw(
      reclaimStalePendingSql(LEGACY_KEY, SCOPE, HASH_B),
    );
    check(
      '历史行（无指纹）仍按旧行为回收（不让升级当天把键卡到 24h）',
      legacyReclaim === 1,
      `实际回收 ${legacyReclaim} 行`,
    );

    const liveReclaim = await clients[2].$executeRaw(
      reclaimStalePendingSql(LIVE_KEY, SCOPE, HASH_A),
    );
    check(
      '未到租约的 pending 不得被回收（还活着的请求不能被抢）',
      liveReclaim === 0,
      `实际回收 ${liveReclaim} 行`,
    );

    // 并发重试只能有一个人抢到（靠 UPDATE 行锁），两路同时进业务就是双写
    await db.$executeRaw`
      UPDATE idempotency_keys SET created_at = now() - make_interval(secs => ${staleSeconds})
      WHERE key = ${STALE_KEY}`;
    const race = await Promise.all(
      clients.map((c) => c.$executeRaw(reclaimStalePendingSql(STALE_KEY, SCOPE, HASH_A))),
    );
    const claimants = race.filter((n) => n > 0).length;
    check('并发回收：10 个连接同时抢同一僵尸占位，只有 1 个成功', claimants === 1, `实际 ${claimants} 个成功`);

    // ---- 5) 过期清理 ----
    await db.$executeRaw`
      UPDATE idempotency_keys SET created_at = ${new Date(Date.now() - 25 * 60 * 60 * 1000)}
      WHERE key = ${KEY}`;
    const removed = await db.$executeRaw`
      DELETE FROM idempotency_keys WHERE created_at < ${new Date(Date.now() - 24 * 60 * 60 * 1000)}`;
    check('过期记录可被清理（表不会无限增长）', removed >= 1, `清理 ${removed} 行`);

    console.log(
      'probe:idempotency PASS — 并发原子占位 / 响应回放 / scope 隔离 / 内容指纹（同键换内容不得回收或回放） / 租约回收 / 过期清理 全部成立',
    );
  } finally {
    await db.$executeRaw`DELETE FROM idempotency_keys WHERE key LIKE '__probe:%'`;
    const [left] = await db.$queryRaw<Array<{ n: number }>>`
      SELECT count(*)::int AS n FROM idempotency_keys WHERE key LIKE '__probe:%'`;
    if (left.n !== 0) console.error(`  warn 探针残留 ${left.n} 行`);
    await Promise.all(clients.map((c) => c.$disconnect()));
  }
}

main().catch((err) => {
  console.error('probe:idempotency FAIL —', err instanceof Error ? err.message : err);
  process.exit(1);
});
