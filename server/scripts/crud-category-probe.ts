
import { CATEGORY_SORT_ORDER_MAX, ERR, LOG_ACTIONS } from '@butler/api-contracts';
import { PrismaService } from '../src/modules/prisma/prisma.service.js';
import { OperationLogService } from '../src/modules/system/operation-log.service.js';
import { MasterDataCategoryService } from '../src/modules/product/master-data/master-data-category.service.js';
import { BizException } from '../src/common/exceptions/biz.exception.js';
import { normalizeForDup } from '../src/common/utils/name-dup.js';
import { CONCURRENCY, makeCheck, makeOperator, resolveConnectionString } from './crud-probe-lib.js';

const check = makeCheck('crud-category');

async function main() {
  const prisma = new PrismaService(resolveConnectionString(), CONCURRENCY + 10);
  const service = new MasterDataCategoryService(prisma, new OperationLogService(prisma));
  const base = `zq${Date.now().toString(36).slice(-6)}`;
  const created: bigint[] = [];

  try {
    const user = await prisma.user.findFirst({ select: { id: true, username: true } });
    if (!user) throw new Error('库里没有用户，无法写审计（先 pnpm db:seed）');
    const operator = makeOperator(user);

    const maxSiblingSortOrder = async (parentId: bigint | null): Promise<number> => {
      const row = await prisma.category.aggregate({ where: { parentId }, _max: { sortOrder: true } });
      return row._max.sortOrder ?? 0;
    };
    const mk = async (name: string, parentId: bigint | null = null) => {
      const sortOrder = (await maxSiblingSortOrder(parentId)) + 1;
      const r = await prisma.category.create({
        data: { name, nameNorm: normalizeForDup(name), parentId, sortOrder },
        select: { id: true },
      });
      created.push(r.id);
      return r.id;
    };

    const rootId = await mk(`${base}_u`);
    const parentB = await mk(`${base}_p2`);

    const targets = Array.from({ length: CONCURRENCY }, (_, i) => `${base}_n${i}`);
    const settled = await Promise.allSettled(
      targets.map((name) =>
        service.update({ id: Number(rootId), name, version: 0 } as never, operator, '127.0.0.1'),
      ),
    );
    const ok = settled.filter((s) => s.status === 'fulfilled');
    const bad = settled.filter((s): s is PromiseRejectedResult => s.status === 'rejected');
    check(`并发 ${CONCURRENCY} 次同行同 version 更新：恰好 1 个成功`, ok.length === 1, `成功 ${ok.length} 个`);
    check(
      `其余 ${CONCURRENCY - 1} 个全部 CATEGORY_VERSION_CONFLICT（没有静默覆盖）`,
      bad.length === CONCURRENCY - 1 &&
        bad.every(
          (r) => r.reason instanceof BizException && r.reason.bizCode === ERR.PRODUCT.CATEGORY_VERSION_CONFLICT,
        ),
      bad.map((r) => (r.reason instanceof BizException ? r.reason.bizCode : String(r.reason))).join(','),
    );
    const conflict = bad[0]?.reason as BizException | undefined;
    const details = conflict?.bizDetails as { currentVersion?: number } | undefined;
    check('冲突 details 带 currentVersion（前端可自动换令牌）', details?.currentVersion === 1, JSON.stringify(details));

    const after = await prisma.category.findUniqueOrThrow({
      where: { id: rootId },
      select: { name: true, version: true },
    });
    const winner = (ok[0] as PromiseFulfilledResult<{ name: string }>).value.name;
    check('version 只前进一步', after.version === 1, `version=${after.version}`);
    check('终值 = 胜出者的写入（无丢失更新）', after.name === winner, `终值=${after.name} 胜出=${winner}`);
    const auditCount = await prisma.operationLog.count({
      where: { targetId: rootId, action: LOG_ACTIONS.CATEGORY_UPDATE },
    });
    check('operation_logs 恰好 1 条 CATEGORY_UPDATE（审计与写同一事务）', auditCount === 1, `实际 ${auditCount} 条`);

    const noop = await service.update(
      { id: Number(rootId), name: after.name, version: after.version } as never,
      operator,
      '127.0.0.1',
    );
    const afterNoop = await prisma.category.findUniqueOrThrow({
      where: { id: rootId },
      select: { version: true },
    });
    const auditNoop = await prisma.operationLog.count({
      where: { targetId: rootId, action: LOG_ACTIONS.CATEGORY_UPDATE },
    });
    check('空保存：version 不前进', afterNoop.version === 1, `version=${afterNoop.version}`);
    check('空保存：不新增审计', auditNoop === 1, `实际 ${auditNoop} 条`);
    check('空保存：返回当前行', noop.version === 1, `返回 version=${noop.version}`);

    const beforeMove = await prisma.category.findUniqueOrThrow({
      where: { id: rootId },
      select: { name: true, parentId: true, version: true },
    });
    await service.update(
      { id: Number(rootId), parentId: Number(parentB), version: beforeMove.version } as never,
      operator,
      '127.0.0.1',
    );
    const afterMove = await prisma.category.findUniqueOrThrow({
      where: { id: rootId },
      select: { name: true, parentId: true, version: true },
    });
    check('差量：没带 name 的移动没有改动名字', afterMove.name === beforeMove.name, `${afterMove.name} vs ${beforeMove.name}`);
    check('差量：父级已变更', afterMove.parentId === parentB, `parentId=${afterMove.parentId}`);

    const cycleParent = await mk(`${base}_cp`);
    const cycleChild = await mk(`${base}_cc`, cycleParent);
    const cpBefore = await prisma.category.findUniqueOrThrow({
      where: { id: cycleParent },
      select: { parentId: true, version: true },
    });
    let cycleErr: BizException | undefined;
    try {
      await service.update(
        { id: Number(cycleParent), parentId: Number(cycleChild), version: cpBefore.version } as never,
        operator,
        '127.0.0.1',
      );
    } catch (e) {
      cycleErr = e as BizException;
    }
    const cpAfter = await prisma.category.findUniqueOrThrow({
      where: { id: cycleParent },
      select: { parentId: true, version: true },
    });
    check('反向移动被拒：CATEGORY_CYCLE', cycleErr?.bizCode === ERR.PRODUCT.CATEGORY_CYCLE, String(cycleErr?.bizCode));
    check(
      '被拒后父级位置与版本原封不动（没有留下半截写入）',
      cpAfter.parentId === cpBefore.parentId && cpAfter.version === cpBefore.version,
      `parentId=${cpAfter.parentId} version=${cpAfter.version}`,
    );

    const dupName = `${base}_dup`;
    const createSettled = await Promise.allSettled(
      Array.from({ length: CONCURRENCY }, () =>
        service.create({ name: dupName, parentId: null } as never, operator, '127.0.0.1'),
      ),
    );
    const createOk = createSettled.filter((s) => s.status === 'fulfilled');
    const createBad = createSettled.filter((s): s is PromiseRejectedResult => s.status === 'rejected');
    check(`同级同名并发 ${CONCURRENCY} 次建：恰好 1 个成功`, createOk.length === 1, `成功 ${createOk.length} 个`);
    check(
      '其余全部是业务码（NAME_DUPLICATED，不是 500）',
      createBad.length === CONCURRENCY - 1 &&
        createBad.every((r) => r.reason instanceof BizException && r.reason.bizCode === ERR.PRODUCT.NAME_DUPLICATED),
      createBad.slice(0, 3).map((r) => (r.reason instanceof BizException ? r.reason.bizCode : String(r.reason))).join(','),
    );
    const dupRows = await prisma.category.findMany({ where: { name: dupName }, select: { id: true } });
    check('库里该名只有 1 行', dupRows.length === 1, `${dupRows.length} 行`);
    check(
      'create：审计恰好 1 条（建档与留痕同事务）',
      (await prisma.operationLog.count({ where: { targetId: dupRows[0]!.id, action: LOG_ACTIONS.CATEGORY_CREATE } })) === 1,
    );

    const raceParent = await mk(`${base}_rp`);
    const raceSettled = await Promise.allSettled([
      service.delete({ id: Number(raceParent), version: 0 } as never, operator, '127.0.0.1'),
      service.create({ name: `${base}_rc`, parentId: Number(raceParent) } as never, operator, '127.0.0.1'),
    ]);
    for (const s of raceSettled) {
      if (s.status === 'rejected') {
        check(
          '竞争失败方是业务码（HAS_CHILDREN / NOT_FOUND），不是 500',
          s.reason instanceof BizException,
          String(s.reason),
        );
      }
    }
    const parentGone = (await prisma.category.findUnique({ where: { id: raceParent }, select: { id: true } })) === null;
    const orphan = await prisma.category.count({ where: { parentId: raceParent } });
    check('没有挂在已删父级下的孤儿行（父没了子必为 0）', !parentGone || orphan === 0, `父已删=${parentGone} 子=${orphan}`);

    const staleId = await mk(`${base}_stale`);
    let staleErr: BizException | undefined;
    try {
      await service.delete({ id: Number(staleId), version: 99 } as never, operator, '127.0.0.1');
    } catch (e) {
      staleErr = e as BizException;
    }
    const staleDetails = staleErr?.bizDetails as
      | { currentVersion?: number; expectedVersion?: number }
      | undefined;
    check(
      '删除撞陈旧 version：details 带 currentVersion/expectedVersion',
      staleErr?.bizCode === ERR.PRODUCT.CATEGORY_VERSION_CONFLICT &&
        staleDetails?.currentVersion === 0 &&
        staleDetails?.expectedVersion === 99,
      `${staleErr?.bizCode} ${JSON.stringify(staleDetails)}`,
    );

    const overflowParent = await mk(`${base}_of`);
    const mkAt = async (name: string, parentId: bigint, sortOrder: number) => {
      const row = await prisma.category.create({
        data: { name, nameNorm: normalizeForDup(name), parentId, sortOrder },
        select: { id: true },
      });
      created.push(row.id);
      return row.id;
    };
    await mkAt(`${base}_hi`, overflowParent, CATEGORY_SORT_ORDER_MAX);
    const lowId = await mkAt(`${base}_lo`, overflowParent, 1);
    const normalizedNode = await service.create(
      { name: `${base}_new`, parentId: Number(overflowParent) } as never,
      operator,
      '127.0.0.1',
    );
    created.push(BigInt(normalizedNode.id));
    const afterNormalize = await prisma.category.findMany({
      where: { parentId: overflowParent },
      select: { id: true, sortOrder: true, name: true },
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    });
    check(
      '序号顶到上界：建档触发同级归档成 1..n',
      JSON.stringify(afterNormalize.map((r) => r.sortOrder)) === JSON.stringify([1, 2, 3]),
      JSON.stringify(afterNormalize.map((r) => r.sortOrder)),
    );
    check('上界归档后新节点落末位', normalizedNode.sortOrder === 3, `sortOrder=${normalizedNode.sortOrder}`);
    const createAudit = await prisma.operationLog.findFirst({
      where: { targetId: BigInt(normalizedNode.id), action: LOG_ACTIONS.CATEGORY_CREATE },
      select: { detail: true },
    });
    check(
      '建档审计记 renumbered',
      (createAudit?.detail as { renumbered?: number } | null)?.renumbered === 2,
      JSON.stringify(createAudit?.detail),
    );

    await prisma.category.update({
      where: { id: lowId },
      data: { sortOrder: CATEGORY_SORT_ORDER_MAX },
    });
    const moveId = await mk(`${base}_mv`);
    await service.update(
      { id: Number(moveId), parentId: Number(overflowParent), version: 0 } as never,
      operator,
      '127.0.0.1',
    );
    const afterBoundMove = await prisma.category.findMany({
      where: { parentId: overflowParent },
      select: { id: true, sortOrder: true },
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    });
    check(
      '换父到上界同级：同样触发归档成 1..n',
      JSON.stringify(afterBoundMove.map((r) => r.sortOrder)) === JSON.stringify([1, 2, 3, 4]),
      JSON.stringify(afterBoundMove.map((r) => r.sortOrder)),
    );
    check(
      '换父后的分类落末位',
      afterBoundMove[afterBoundMove.length - 1]?.id === moveId && afterBoundMove[afterBoundMove.length - 1]?.sortOrder === 4,
      JSON.stringify({ id: afterBoundMove[afterBoundMove.length - 1]?.id.toString(), sortOrder: afterBoundMove[afterBoundMove.length - 1]?.sortOrder }),
    );

    console.log(
      'probe:crud-category PASS — 并发互斥 / 无丢失更新 / 审计同事务 / 空保存不写 / 差量不碰 name / 反向移动防环 / 同级同名只建一行 / 删父建子无孤儿 / 陈旧令牌带 details / 序号上界归档全部成立',
    );
  } finally {
    if (created.length) {
      await prisma.operationLog.deleteMany({ where: { targetId: { in: created } } }).catch(() => undefined);

      const rows = await prisma.category
        .findMany({ where: { id: { in: created } }, select: { id: true, parentId: true } })
        .catch(() => []);
      const childIds = rows.filter((r) => r.parentId != null).map((r) => r.id);
      const rootIds = rows.filter((r) => r.parentId == null).map((r) => r.id);
      await prisma.category.deleteMany({ where: { id: { in: childIds } } }).catch(() => undefined);
      await prisma.category.deleteMany({ where: { id: { in: rootIds } } }).catch(() => undefined);
    }
    await prisma.$disconnect().catch(() => undefined);
  }
}

main().catch((err) => {
  console.error('probe:crud-category FAIL —', err instanceof Error ? err.message : err);
  process.exit(1);
});
