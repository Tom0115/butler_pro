
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BRAND_STATUS, ERR, LOG_ACTIONS } from '@butler/api-contracts';
import { PrismaService } from '../src/modules/prisma/prisma.service.js';
import { OperationLogService } from '../src/modules/system/operation-log.service.js';
import { MasterDataBrandService } from '../src/modules/product/master-data/master-data-brand.service.js';
import { buildBrandSearchText } from '../src/common/utils/search-text.js';
import { normalizeForDup } from '../src/common/utils/name-dup.js';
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

const CONCURRENCY = 50;

async function main() {

  const prisma = new PrismaService(resolveConnectionString(), CONCURRENCY + 10);
  const service = new MasterDataBrandService(prisma, new OperationLogService(prisma));

  const name = `__probe_品牌_${Date.now()}`;
  let brandId: bigint | null = null;

  try {

    const user = await prisma.user.findFirst({ select: { id: true, username: true } });
    if (!user) throw new Error('库里没有用户，无法写审计（先 pnpm db:seed）');
    const operator = {
      sub: String(user.id),
      username: user.username,
      name: user.username,
      tokenVersion: 0,
    } as JwtUserPayload;

    const row = await prisma.brand.create({
      data: { name, nameNorm: normalizeForDup(name), searchToken: buildBrandSearchText(name), creatorId: user.id },
      select: { id: true, version: true },
    });
    brandId = row.id;
    check('临时品牌已建（version=0）', row.version === 0);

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

    const conflict = rejected[0]?.reason as BizException | undefined;
    const details = conflict?.bizDetails as { currentVersion?: number } | undefined;
    check('冲突 details 带 currentVersion（前端可自动换令牌）', details?.currentVersion === 1, JSON.stringify(details));

    const after = await prisma.brand.findUniqueOrThrow({
      where: { id: brandId },
      select: { name: true, version: true },
    });
    check('version 只前进一步（失败者没有推进它）', after.version === 1, `version=${after.version}`);
    const winner = (fulfilled[0] as PromiseFulfilledResult<{ name: string }>).value.name;
    check('终值 = 胜出者的写入（无丢失更新）', after.name === winner, `终值=${after.name} 胜出=${winner}`);

    const auditCount = await prisma.operationLog.count({
      where: { targetId: brandId, action: LOG_ACTIONS.BRAND_UPDATE },
    });
    check('operation_logs 恰好 1 条 BRAND_UPDATE（审计与写同一事务）', auditCount === 1, `实际 ${auditCount} 条`);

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

    const offName = `${name}_off`;
    const offRow = await prisma.brand.create({
      data: { name: offName, nameNorm: normalizeForDup(offName), searchToken: buildBrandSearchText(offName), status: BRAND_STATUS.DISABLED, creatorId: user.id },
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

    const staleName = `${name}_stale`;
    const staleRow = await prisma.brand.create({
      data: { name: staleName, nameNorm: normalizeForDup(staleName), searchToken: buildBrandSearchText(staleName), creatorId: user.id },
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

    const stName = `${name}_st`;
    const stRow = await prisma.brand.create({
      data: { name: stName, nameNorm: normalizeForDup(stName), searchToken: buildBrandSearchText(stName), creatorId: user.id },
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

    const alName = `${name}_sk_already`;
    const alRow = await prisma.brand.create({
      data: {
        name: alName,
        nameNorm: normalizeForDup(alName),
        searchToken: buildBrandSearchText(alName),
        creatorId: user.id,
        status: BRAND_STATUS.DISABLED,
      },
      select: { id: true },
    });
    const mvName = `${name}_sk_move`;
    const mvRow = await prisma.brand.create({
      data: { name: mvName, nameNorm: normalizeForDup(mvName), searchToken: buildBrandSearchText(mvName), creatorId: user.id },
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

    const bdIds: number[] = [];
    for (const suffix of ['bd1', 'bd2']) {
      const nm = `${name}_${suffix}`;
      const r = await prisma.brand.create({
        data: { name: nm, nameNorm: normalizeForDup(nm), searchToken: buildBrandSearchText(nm), creatorId: user.id },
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

    const pgIds: bigint[] = [];
    for (let i = 0; i < 30; i += 1) {
      const nm = `${name}_pg_${i}`;
      const r = await prisma.brand.create({
        data: { name: nm, nameNorm: normalizeForDup(nm), searchToken: buildBrandSearchText(nm), creatorId: user.id },
        select: { id: true },
      });
      pgIds.push(r.id);
    }
    let churning = true;
    const churn = (async () => {
      for (let round = 1; churning && round <= 300; round += 1) {
        const nm = `${name}_pg_tmp_${round}`;
        const row = await prisma.brand.create({
          data: { name: nm, nameNorm: normalizeForDup(nm), searchToken: buildBrandSearchText(nm), creatorId: user.id },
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
