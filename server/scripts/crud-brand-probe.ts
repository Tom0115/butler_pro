/**
 * 品牌写路径并发探针（2026-11-05，crud.md §12 红线 1 的可执行证据）。
 *
 * 为什么需要它：品牌 update 的「并发不出问题」此前只是推理——单测把 updateManyAndReturn 桩成
 * 空数组，只证明「我处理了这个分支」，不证明「两个真事务同时写同一行时，数据库确实只让一个赢」。
 * 本探针跑真库、真 service、真事务：
 *   1. 50 个并发、同一 version、各自写不同新名：恰好 1 个成功，49 个 BRAND_VERSION_CONFLICT（details 带 currentVersion）
 *   2. 库里 version 只前进一步，终值 = 胜出者（没有丢失更新，也没有第二个写入）
 *   3. operation_logs 里该品牌恰好 1 条 BRAND_UPDATE：证明审计与写同一事务，失败者不留痕
 *   4. 空保存（三列都没变）不涨 version、不写审计（坑 167 同源口径）
 *   5. 差量提交：只带 status 的并发写只有一个成功，且**名字一个字没动**（换令牌重发不得覆盖他人改名）
 *   6. 50 并发 ensure 同名：只建一条、全部指向同一行、审计恰好 1 条
 *   7. 2 并发 delete 同一行同 version：只成一次，另一个是业务码而不是 500
 *   8. 50 并发 create 同名：唯一索引挡住，只建一行、只留一条痕
 *   9. 50 并发 batchStatus 同一批：合计只改到 1 行、version 只前进 1 步
 *  10. 2 并发 batchDelete 同一批：合计只删一遍，两边都满足 deleted + skipped = attempted
 *
 * 安全性：品牌名用 `__probe_` 前缀，结束按 id 删净（含本轮写下的 operation_logs），只碰自己造的行。
 * 用法：pnpm --filter @butler/server probe:crud-brand（需 dev PG 在线；连接串取 DATABASE_URL，缺省回退 server/.env）
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BRAND_STATUS, ERR, LOG_ACTIONS } from '@butler/api-contracts';
import { PrismaService } from '../src/modules/prisma/prisma.service.js';
import { OperationLogService } from '../src/modules/system/operation-log.service.js';
import { MasterDataBrandService } from '../src/modules/product/master-data/master-data-brand.service.js';
import { buildBrandSearchText } from '../src/common/utils/search-text.js';
import { BizException } from '../src/common/exceptions/biz.exception.js';
import type { JwtUserPayload } from '../src/modules/auth/auth.decorators.js';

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
    console.error(`probe:crud-brand FAIL — ${label}${detail ? `（${detail}）` : ''}`);
    process.exit(1);
  }
  console.log(`  ok ${label}`);
}

// 50 并发：足够把「行锁排队 + READ COMMITTED 重新求值 WHERE」的最坏交错压出来，
// 又不至于把 dev PG 的连接打满（池按 CONCURRENCY + 10 配）
const CONCURRENCY = 50;

async function main() {
  // 池要够 CONCURRENCY 个并发事务各占一条连接，否则测的是「池排队」而不是「行锁竞争」
  const prisma = new PrismaService(resolveConnectionString(), CONCURRENCY + 10);
  const service = new MasterDataBrandService(prisma, new OperationLogService(prisma));

  const name = `__probe_品牌_${Date.now()}`;
  let brandId: bigint | null = null;

  try {
    // 操作人要落在真实 users 行上（operation_logs.user_id 有外键）
    const user = await prisma.user.findFirst({ select: { id: true, username: true } });
    if (!user) throw new Error('库里没有用户，无法写审计（先 pnpm db:seed）');
    const operator = {
      sub: String(user.id),
      username: user.username,
      name: user.username,
      tokenVersion: 0,
    } as JwtUserPayload;

    const row = await prisma.brand.create({
      data: { name, searchToken: buildBrandSearchText(name), creatorId: user.id },
      select: { id: true, version: true },
    });
    brandId = row.id;
    check('临时品牌已建（version=0）', row.version === 0);

    // ---- 1) 10 个并发 CAS：各写不同的新名，只有一个能命中 version=0 ----
    const targets = Array.from({ length: CONCURRENCY }, (_, i) => `${name}_改${i}`);
    const settled = await Promise.allSettled(
      targets.map((target) =>
        service.update({ id: Number(brandId), name: target, version: 0 } as never, operator, '127.0.0.1'),
      ),
    );
    const fulfilled = settled.filter((s) => s.status === 'fulfilled');
    const rejected = settled.filter((s): s is PromiseRejectedResult => s.status === 'rejected');
    check(
      `并发 ${CONCURRENCY} 次同行同 version 更新：恰好 1 个成功`,
      fulfilled.length === 1,
      `成功 ${fulfilled.length} 个`,
    );
    check(
      `其余 ${CONCURRENCY - 1} 个全部 BRAND_VERSION_CONFLICT（没有静默覆盖）`,
      rejected.length === CONCURRENCY - 1 &&
        rejected.every(
          (r) => r.reason instanceof BizException && r.reason.bizCode === ERR.PRODUCT.BRAND_VERSION_CONFLICT,
        ),
      rejected.map((r) => (r.reason instanceof BizException ? r.reason.bizCode : String(r.reason))).join(','),
    );
    // details 给程序用：前端要靠 currentVersion 换令牌
    const conflict = rejected[0]?.reason as BizException | undefined;
    const details = conflict?.bizDetails as { currentVersion?: number } | undefined;
    check('冲突 details 带 currentVersion（前端可自动换令牌）', details?.currentVersion === 1, JSON.stringify(details));

    // ---- 2) 数据面：version 只前进一步，终值 = 胜出者写的那一个 ----
    const after = await prisma.brand.findUniqueOrThrow({
      where: { id: brandId },
      select: { name: true, version: true },
    });
    check('version 只前进一步（失败者没有推进它）', after.version === 1, `version=${after.version}`);
    const winner = (fulfilled[0] as PromiseFulfilledResult<{ name: string }>).value.name;
    check('终值 = 胜出者的写入（无丢失更新）', after.name === winner, `终值=${after.name} 胜出=${winner}`);

    // ---- 3) 审计：同事务 → 只有胜出者留痕 ----
    const auditCount = await prisma.operationLog.count({
      where: { targetId: brandId, action: LOG_ACTIONS.BRAND_UPDATE },
    });
    check('operation_logs 恰好 1 条 BRAND_UPDATE（审计与写同一事务）', auditCount === 1, `实际 ${auditCount} 条`);

    // ---- 4) 空保存：三列都没变 → 不写、不涨版本、不记审计 ----
    const noop = await service.update(
      { id: Number(brandId), name: after.name, version: after.version } as never,
      operator,
      '127.0.0.1',
    );
    const afterNoop = await prisma.brand.findUniqueOrThrow({
      where: { id: brandId },
      select: { version: true },
    });
    const auditAfterNoop = await prisma.operationLog.count({
      where: { targetId: brandId, action: LOG_ACTIONS.BRAND_UPDATE },
    });
    check('空保存：version 不前进', afterNoop.version === 1, `version=${afterNoop.version}`);
    check('空保存：不新增审计', auditAfterNoop === 1, `实际 ${auditAfterNoop} 条`);
    check('空保存：返回当前行（版本与库一致）', noop.version === 1, `返回 version=${noop.version}`);

    // ---- 5) 差量提交：只带 status 的并发写绝不能碰 name ----
    // 这是「冲突后只换令牌、整份表单重发」会静默吃掉他人改名的回归闸门：
    // 请求不带 name，服务端就不能把 name 放进 SET（否则用 undefined/旧值覆盖 = 合法覆盖）
    const beforeDiff = await prisma.brand.findUniqueOrThrow({
      where: { id: brandId },
      select: { name: true, status: true, version: true },
    });
    const diffSettled = await Promise.allSettled(
      Array.from({ length: CONCURRENCY }, () =>
        service.update(
          { id: Number(brandId), status: BRAND_STATUS.DISABLED, version: beforeDiff.version } as never,
          operator,
          '127.0.0.1',
        ),
      ),
    );
    const diffFulfilled = diffSettled.filter((s) => s.status === 'fulfilled').length;
    check('只带 status 的并发更新同样只有 1 个成功', diffFulfilled === 1, `成功 ${diffFulfilled} 个`);
    const afterDiff = await prisma.brand.findUniqueOrThrow({
      where: { id: brandId },
      select: { name: true, status: true, version: true },
    });
    check('差量：没带 name 的写入没有改动名字', afterDiff.name === beforeDiff.name, `${afterDiff.name} vs ${beforeDiff.name}`);
    check('差量：status 已切到停用', afterDiff.status === BRAND_STATUS.DISABLED, afterDiff.status);
    check('差量：version 只前进一步', afterDiff.version === beforeDiff.version + 1, `version=${afterDiff.version}`);

    // ---- 6) ensure 并发同名：只会建一条，且建档与留痕同事务 ----
    // 这是「ensure 拆成 create + opLog 两条独立语句」的回归闸门：无事务时并发会建出多行、审计也可能丢
    const ensureName = `${name}_ensure`;
    const ensureSettled = await Promise.allSettled(
      Array.from({ length: CONCURRENCY }, () =>
        service.ensure({ name: ensureName }, operator, '127.0.0.1'),
      ),
    );
    const ensureRows = ensureSettled
      .filter(
        (s): s is PromiseFulfilledResult<{ id: number; name: string; created: boolean }> =>
          s.status === 'fulfilled',
      )
      .map((s) => s.value);
    check(
      `ensure 并发 ${CONCURRENCY} 次同名：全部正常返回（无异常）`,
      ensureRows.length === CONCURRENCY,
      `成功 ${ensureRows.length} 个`,
    );
    check(
      'ensure 并发同名：恰好 1 个 created:true',
      ensureRows.filter((r) => r.created).length === 1,
      `created:true ${ensureRows.filter((r) => r.created).length} 个`,
    );
    const ensureIds = new Set(ensureRows.map((r) => r.id));
    check('ensure 并发同名：全部指向同一行（没有建出第二条）', ensureIds.size === 1, `${ensureIds.size} 个 id`);
    const ensureId = BigInt([...ensureIds][0]!);
    const ensureAudit = await prisma.operationLog.count({
      where: { targetId: ensureId, action: LOG_ACTIONS.BRAND_ENSURE },
    });
    check('ensure：审计恰好 1 条（建档与留痕同事务）', ensureAudit === 1, `实际 ${ensureAudit} 条`);
    await prisma.operationLog.deleteMany({ where: { targetId: ensureId } });
    await prisma.brand.deleteMany({ where: { id: ensureId } });

    // ---- 6b) ensure 撞停用档：BRAND_DISABLED 带结构化 details（与 create/update 重名冲突同形状） ----
    const offName = `${name}_off`;
    const offRow = await prisma.brand.create({
      data: { name: offName, searchToken: buildBrandSearchText(offName), status: BRAND_STATUS.DISABLED, creatorId: user.id },
      select: { id: true },
    });
    let offErr: BizException | undefined;
    try {
      await service.ensure({ name: offName } as never, operator, '127.0.0.1');
    } catch (e) {
      offErr = e as BizException;
    }
    const offDetails = offErr?.bizDetails as
      | { reason?: string; existing?: { id?: number; name?: string; status?: string } }
      | undefined;
    check(
      'ensure 撞停用档：details 带 reason + existing{id,name,status}',
      offErr?.bizCode === ERR.PRODUCT.BRAND_DISABLED &&
        offDetails?.reason === 'archive_disabled_conflict' &&
        offDetails?.existing?.id === Number(offRow.id) &&
        offDetails?.existing?.status === BRAND_STATUS.DISABLED,
      `${offErr?.bizCode} ${JSON.stringify(offDetails)}`,
    );
    await prisma.operationLog.deleteMany({ where: { targetId: offRow.id } });
    await prisma.brand.deleteMany({ where: { id: offRow.id } });

    // ---- 7) 并发删除同行同 version：只有一个成功，另一个是业务码而不是 500 ----
    const delVersion = afterDiff.version;
    const delSettled = await Promise.allSettled([
      service.delete({ id: Number(brandId), version: delVersion } as never, operator, '127.0.0.1'),
      service.delete({ id: Number(brandId), version: delVersion } as never, operator, '127.0.0.1'),
    ]);
    const delOk = delSettled.filter((s) => s.status === 'fulfilled').length;
    check('2 并发删除同 version：恰好 1 个成功', delOk === 1, `成功 ${delOk} 个`);
    const delFail = delSettled.find(
      (s): s is PromiseRejectedResult => s.status === 'rejected',
    );
    const delCode =
      delFail?.reason instanceof BizException ? delFail.reason.bizCode : String(delFail?.reason);
    check(
      '另一个是 BRAND_NOT_FOUND / BRAND_VERSION_CONFLICT（不是 500）',
      delCode === ERR.PRODUCT.BRAND_NOT_FOUND || delCode === ERR.PRODUCT.BRAND_VERSION_CONFLICT,
      delCode,
    );
    const gone = await prisma.brand.findUnique({ where: { id: brandId }, select: { id: true } });
    check('行已删除（没有「删了又复活」）', gone === null);
    const deletedId = brandId;
    await prisma.operationLog.deleteMany({ where: { targetId: deletedId } });
    brandId = null;

    // ---- 7b) 删除撞陈旧 version：details 带 currentVersion/expectedVersion（前端才能只换令牌重试） ----
    const staleName = `${name}_stale`;
    const staleRow = await prisma.brand.create({
      data: { name: staleName, searchToken: buildBrandSearchText(staleName), creatorId: user.id },
      select: { id: true },
    });
    let staleErr: BizException | undefined;
    try {
      await service.delete({ id: Number(staleRow.id), version: 99 } as never, operator, '127.0.0.1');
    } catch (e) {
      staleErr = e as BizException;
    }
    const staleDetails = staleErr?.bizDetails as
      | { currentVersion?: number; expectedVersion?: number }
      | undefined;
    check(
      '删除撞陈旧 version：details 带 currentVersion/expectedVersion',
      staleErr?.bizCode === ERR.PRODUCT.BRAND_VERSION_CONFLICT &&
        staleDetails?.currentVersion === 0 &&
        staleDetails?.expectedVersion === 99,
      `${staleErr?.bizCode} ${JSON.stringify(staleDetails)}`,
    );
    await prisma.operationLog.deleteMany({ where: { targetId: staleRow.id } });
    await prisma.brand.deleteMany({ where: { id: staleRow.id } });

    // ---- 8) create 并发同名：唯一索引 + P2002 映射兜底，只建一行、只留一条痕 ----
    const dupName = `${name}_dup`;
    const createSettled = await Promise.allSettled(
      Array.from({ length: CONCURRENCY }, () =>
        service.create({ name: dupName } as never, operator, '127.0.0.1'),
      ),
    );
    const createOk = createSettled.filter((s) => s.status === 'fulfilled');
    const createBad = createSettled.filter(
      (s): s is PromiseRejectedResult => s.status === 'rejected',
    );
    check(
      `create 并发 ${CONCURRENCY} 次同名：恰好 1 个成功`,
      createOk.length === 1,
      `成功 ${createOk.length} 个`,
    );
    check(
      '其余全部 BRAND_EXISTS（唯一索引兜底，不是 500）',
      createBad.length === CONCURRENCY - 1 &&
        createBad.every(
          (r) => r.reason instanceof BizException && r.reason.bizCode === ERR.PRODUCT.BRAND_EXISTS,
        ),
      createBad
        .slice(0, 3)
        .map((r) => (r.reason instanceof BizException ? r.reason.bizCode : String(r.reason)))
        .join(','),
    );
    const dupRows = await prisma.brand.findMany({ where: { name: dupName }, select: { id: true } });
    check('库里该名只有 1 行（没有建出重复档案）', dupRows.length === 1, `${dupRows.length} 行`);
    const dupId = dupRows[0]!.id;
    const dupAudit = await prisma.operationLog.count({
      where: { targetId: dupId, action: LOG_ACTIONS.BRAND_CREATE },
    });
    check('create：审计恰好 1 条（建档与留痕同事务）', dupAudit === 1, `实际 ${dupAudit} 条`);
    await prisma.operationLog.deleteMany({ where: { targetId: dupId } });
    await prisma.brand.deleteMany({ where: { id: dupId } });

    // ---- 9) batchStatus 并发同一批：只有一次真改到行，version 不会被推进多次 ----
    const stName = `${name}_st`;
    const stRow = await prisma.brand.create({
      data: { name: stName, searchToken: buildBrandSearchText(stName), creatorId: user.id },
      select: { id: true },
    });
    const stSettled = await Promise.allSettled(
      Array.from({ length: CONCURRENCY }, () =>
        service.batchStatus(
          { ids: [Number(stRow.id)], status: BRAND_STATUS.DISABLED } as never,
          operator,
          '127.0.0.1',
        ),
      ),
    );
    check(
      'batchStatus 并发：全部正常返回（没有 500）',
      stSettled.every((s) => s.status === 'fulfilled'),
      stSettled
        .filter((s): s is PromiseRejectedResult => s.status === 'rejected')
        .map((r) => String(r.reason))
        .join(','),
    );
    const stUpdated = stSettled.reduce(
      (sum, s) => sum + (s.status === 'fulfilled' ? (s.value as { updated: number }).updated : 0),
      0,
    );
    check(
      'batchStatus 并发：合计只改到 1 行（其余已命中目标状态）',
      stUpdated === 1,
      `合计 updated=${stUpdated}`,
    );
    const stAfter = await prisma.brand.findUniqueOrThrow({
      where: { id: stRow.id },
      select: { status: true, version: true },
    });
    check(
      'batchStatus：状态已切换且 version 只前进 1 步',
      stAfter.status === BRAND_STATUS.DISABLED && stAfter.version === 1,
      `status=${stAfter.status} version=${stAfter.version}`,
    );
    await prisma.operationLog.deleteMany({ where: { targetId: stRow.id } });
    await prisma.brand.deleteMany({ where: { id: stRow.id } });

    // ---- 9b) batchStatus 的 skipped 原因：已是目标状态 → already；行已不存在 → missing ----
    const alName = `${name}_sk_already`;
    const alRow = await prisma.brand.create({
      data: {
        name: alName,
        searchToken: buildBrandSearchText(alName),
        creatorId: user.id,
        status: BRAND_STATUS.DISABLED,
      },
      select: { id: true },
    });
    const mvName = `${name}_sk_move`;
    const mvRow = await prisma.brand.create({
      data: { name: mvName, searchToken: buildBrandSearchText(mvName), creatorId: user.id },
      select: { id: true },
    });
    const missingId = 999_999_999;
    const skResult = await service.batchStatus(
      { ids: [Number(mvRow.id), Number(alRow.id), missingId], status: BRAND_STATUS.DISABLED } as never,
      operator,
      '127.0.0.1',
    );
    check('skipped：真改的只有 1 行', skResult.updated === 1, `updated=${skResult.updated}`);
    check(
      'skipped：已是目标状态的行→already',
      skResult.skipped.some((s) => s.id === Number(alRow.id) && s.reason === 'already'),
      JSON.stringify(skResult.skipped),
    );
    check(
      'skipped：库里已不存在的行→missing（前端据此提示刷新）',
      skResult.skipped.some((s) => s.id === missingId && s.reason === 'missing'),
      JSON.stringify(skResult.skipped),
    );
    check(
      'skipped：updated + skipped 覆盖全部入参（不重不漏）',
      skResult.updated + skResult.skipped.length === 3,
      `updated=${skResult.updated} skipped=${skResult.skipped.length}`,
    );
    await prisma.operationLog.deleteMany({ where: { targetId: { in: [alRow.id, mvRow.id] } } });
    await prisma.brand.deleteMany({ where: { id: { in: [alRow.id, mvRow.id] } } });

    // ---- 10) batchDelete 并发同一批：合计只删一遍，两边都满足 deleted + skipped = attempted ----
    const bdIds: number[] = [];
    for (const suffix of ['bd1', 'bd2']) {
      const nm = `${name}_${suffix}`;
      const r = await prisma.brand.create({
        data: { name: nm, searchToken: buildBrandSearchText(nm), creatorId: user.id },
        select: { id: true },
      });
      bdIds.push(Number(r.id));
    }
    const bdSettled = await Promise.allSettled([
      service.batchDelete({ ids: bdIds } as never, operator, '127.0.0.1'),
      service.batchDelete({ ids: bdIds } as never, operator, '127.0.0.1'),
    ]);
    check(
      'batchDelete 并发：两个都正常返回（没有 500）',
      bdSettled.every((s) => s.status === 'fulfilled'),
      bdSettled
        .filter((s): s is PromiseRejectedResult => s.status === 'rejected')
        .map((r) => String(r.reason))
        .join(','),
    );
    const bdResults = bdSettled.map(
      (s) => (s as PromiseFulfilledResult<{ deleted: number; skipped: unknown[] }>).value,
    );
    const bdDeleted = bdResults.reduce((sum, r) => sum + r.deleted, 0);
    check('batchDelete 并发：合计只删了 2 行（没有重复删除/重复计数）', bdDeleted === 2, `合计 deleted=${bdDeleted}`);
    check(
      '两边都满足 deleted + skipped = attempted',
      bdResults.every((r) => r.deleted + r.skipped.length === 2),
      JSON.stringify(bdResults.map((r) => ({ deleted: r.deleted, skipped: r.skipped.length }))),
    );
    const bdLeft = await prisma.brand.count({
      where: { id: { in: bdIds.map((i) => BigInt(i)) } },
    });
    check('行确实都删掉了', bdLeft === 0, `剩 ${bdLeft} 行`);
    await prisma.operationLog.deleteMany({
      where: { targetId: { in: bdIds.map((i) => BigInt(i)) } },
    });

    // ---- 11) list 分页自洽：并发增删下，rows 与 total 必须来自同一个只读快照 ----
    // 不变量：list.length === min(pageSize, max(0, total - skip))；两条独立查询（READ COMMITTED）会偶发破坏它
    const pgIds: bigint[] = [];
    for (let i = 0; i < 30; i += 1) {
      const nm = `${name}_pg_${i}`;
      const r = await prisma.brand.create({
        data: { name: nm, searchToken: buildBrandSearchText(nm), creatorId: user.id },
        select: { id: true },
      });
      pgIds.push(r.id);
    }
    let churning = true;
    const churn = (async () => {
      for (let round = 1; churning && round <= 300; round += 1) {
        const nm = `${name}_pg_tmp_${round}`;
        const row = await prisma.brand.create({
          data: { name: nm, searchToken: buildBrandSearchText(nm), creatorId: user.id },
          select: { id: true },
        });
        await prisma.brand.delete({ where: { id: row.id } });
      }
    })();
    let mismatch = '';
    for (let i = 0; i < 40; i += 1) {
      const pageSize = 20;
      const page = 2;
      const r = await service.list({ page, pageSize } as never);
      const expected = Math.min(pageSize, Math.max(0, r.total - (page - 1) * pageSize));
      if (r.list.length !== expected) {
        mismatch = `total=${r.total} list=${r.list.length} expected=${expected}`;
        break;
      }
    }
    churning = false;
    await churn.catch(() => undefined);
    check('并发增删下 list 的 rows 与 total 始终同快照（40 次翻页无自相矛盾）', mismatch === '', mismatch);
    await prisma.brand.deleteMany({ where: { id: { in: pgIds } } });

    console.log(
      'probe:crud-brand PASS — 并发互斥 / 无丢失更新 / 审计同事务 / 空保存不写 / ensure 只建一条 / 并发删除只成一次 / create 并发同名只建一行 / batchStatus 只推进一次且 skipped 分清 already·missing / batchDelete 只删一遍 / list 分页同快照 全部成立',
    );
  } finally {
    if (brandId != null) {
      await prisma.operationLog.deleteMany({ where: { targetId: brandId } }).catch(() => undefined);
      await prisma.brand.deleteMany({ where: { id: brandId } }).catch(() => undefined);
    }
    await prisma.$disconnect().catch(() => undefined);
  }
}

main().catch((err) => {
  console.error('probe:crud-brand FAIL —', err instanceof Error ? err.message : err);
  process.exit(1);
});
