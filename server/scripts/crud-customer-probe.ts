import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CUSTOMER_OPTIONS_LIMIT, CUSTOMER_STATUS, ERR, LOG_ACTIONS } from '@butler/api-contracts';
import { PrismaService } from '../src/modules/prisma/prisma.service.js';
import { OperationLogService } from '../src/modules/system/operation-log.service.js';
import { CustomerService } from '../src/modules/customer/customer.service.js';
import { BizException } from '../src/common/exceptions/biz.exception.js';
import { normalizeForDup } from '../src/common/utils/name-dup.js';
import { parseDate } from '../src/common/utils/date.js';
import { buildCustomerSearchText } from '../src/common/utils/search-text.js';
import type { AuthUser } from '../src/modules/auth/auth.decorators.js';
import { toDbId } from '../src/common/utils/wire-id.js';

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
    throw new Error(`${label}${detail ? `（${detail}）` : ''}`);
  }
  console.log(`  ok ${label}`);
}

const CONCURRENCY = 50;

async function main() {
  const prisma = new PrismaService(resolveConnectionString(), CONCURRENCY + 10);
  const service = new CustomerService(prisma, new OperationLogService(prisma));

  const name = `__probe_客户_${Date.now()}`;
  let customerId: bigint | null = null;
  const probeIds: bigint[] = [];

  try {
    const user = await prisma.user.findFirst({ select: { id: true, username: true } });
    if (!user) throw new Error('库里没有用户，无法写审计（先 pnpm db:seed）');
    const operator = {
      id: user.id,
      username: user.username,
      name: user.username,
      tokenVersion: 0,
    } as AuthUser;

    const row = await prisma.customer.create({
      data: { name, nameNorm: normalizeForDup(name), creatorId: user.id },
      select: { id: true, version: true },
    });
    customerId = row.id;
    check('临时客户已建（version=0）', row.version === 0);

    const targets = Array.from({ length: CONCURRENCY }, (_, i) => `${name}_改${i}`);
    const settled = await Promise.allSettled(
      targets.map((target) =>
        service.update({ id: String(customerId), name: target, version: 0 } as never, operator),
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
      `其余 ${CONCURRENCY - 1} 个全部 CUSTOMER_VERSION_CONFLICT（没有静默覆盖）`,
      rejected.length === CONCURRENCY - 1 &&
        rejected.every(
          (r) => r.reason instanceof BizException && r.reason.bizCode === ERR.CUSTOMER.VERSION_CONFLICT,
        ),
      rejected.map((r) => (r.reason instanceof BizException ? r.reason.bizCode : String(r.reason))).join(','),
    );

    const conflict = rejected[0]?.reason as BizException | undefined;
    const details = conflict?.bizDetails as { currentVersion?: number } | undefined;
    check('冲突 details 带 currentVersion（前端可自动换令牌）', details?.currentVersion === 1, JSON.stringify(details));

    const after = await prisma.customer.findUniqueOrThrow({
      where: { id: customerId },
      select: { name: true, nameNorm: true, version: true },
    });
    check('version 只前进一步（失败者没有推进它）', after.version === 1, `version=${after.version}`);
    const winner = (fulfilled[0] as PromiseFulfilledResult<{ name: string }>).value.name;
    check('终值 = 胜出者的写入（无丢失更新）', after.name === winner, `终值=${after.name} 胜出=${winner}`);
    check(
      'name_norm 随改名重算（等于胜出者名的 dup 归一）',
      after.nameNorm === normalizeForDup(winner),
      `${after.nameNorm} vs ${normalizeForDup(winner)}`,
    );

    const auditCount = await prisma.operationLog.count({
      where: { targetId: customerId, action: LOG_ACTIONS.CUSTOMER_UPDATE },
    });
    check('operation_logs 恰好 1 条 CUSTOMER_UPDATE（审计与写同一事务）', auditCount === 1, `实际 ${auditCount} 条`);

    const noop = await service.update(
      { id: String(customerId), name: after.name, version: after.version } as never,
      operator,
    );
    const afterNoop = await prisma.customer.findUniqueOrThrow({
      where: { id: customerId },
      select: { version: true },
    });
    const auditAfterNoop = await prisma.operationLog.count({
      where: { targetId: customerId, action: LOG_ACTIONS.CUSTOMER_UPDATE },
    });
    check('空保存：version 不前进', afterNoop.version === 1, `version=${afterNoop.version}`);
    check('空保存：不新增审计', auditAfterNoop === 1, `实际 ${auditAfterNoop} 条`);
    check('空保存：返回当前行（版本与库一致）', noop.version === 1, `返回 version=${noop.version}`);

    const beforeDiff = await prisma.customer.findUniqueOrThrow({
      where: { id: customerId },
      select: { name: true, status: true, version: true },
    });
    const diffSettled = await Promise.allSettled(
      Array.from({ length: CONCURRENCY }, () =>
        service.update(
          { id: String(customerId), status: CUSTOMER_STATUS.DISABLED, version: beforeDiff.version } as never,
          operator,
        ),
      ),
    );
    const diffFulfilled = diffSettled.filter((s) => s.status === 'fulfilled').length;
    check('只带 status 的并发更新同样只有 1 个成功', diffFulfilled === 1, `成功 ${diffFulfilled} 个`);
    const afterDiff = await prisma.customer.findUniqueOrThrow({
      where: { id: customerId },
      select: { name: true, status: true, version: true },
    });
    check('差量：没带 name 的写入没有改动名字', afterDiff.name === beforeDiff.name, `${afterDiff.name} vs ${beforeDiff.name}`);
    check('差量：status 已切到停用', afterDiff.status === CUSTOMER_STATUS.DISABLED, afterDiff.status);
    check('差量：version 只前进一步', afterDiff.version === beforeDiff.version + 1, `version=${afterDiff.version}`);

    const clashBase = `${name}_clash`;
    const clashA = await prisma.customer.create({
      data: { name: `${clashBase}_a`, nameNorm: normalizeForDup(`${clashBase}_a`), creatorId: user.id },
      select: { id: true, name: true, version: true },
    });
    const clashB = await prisma.customer.create({
      data: { name: `${clashBase}_b`, nameNorm: normalizeForDup(`${clashBase}_b`), creatorId: user.id },
      select: { id: true },
    });
    let clashErr: BizException | undefined;
    try {
      await service.update(
        { id: String(clashA.id), name: `${clashBase}_b`, version: clashA.version } as never,
        operator,
      );
    } catch (e) {
      clashErr = e as BizException;
    }
    check(
      '改名撞名：CUSTOMER_EXISTS（唯一索引兜底，不是 500）',
      clashErr?.bizCode === ERR.CUSTOMER.EXISTS,
      String(clashErr?.bizCode),
    );
    const clashAfter = await prisma.customer.findUniqueOrThrow({
      where: { id: clashA.id },
      select: { name: true, version: true },
    });
    check(
      '改名撞名：A 行原样（version 未推进、名字未变）',
      clashAfter.name === clashA.name && clashAfter.version === clashA.version,
      `${clashAfter.name} v${clashAfter.version}（期望 ${clashA.name} v${clashA.version}）`,
    );
    await prisma.operationLog.deleteMany({ where: { targetId: { in: [clashA.id, clashB.id] } } });
    await prisma.customer.deleteMany({ where: { id: { in: [clashA.id, clashB.id] } } });

    const ensureName = `${name}_ensure`;
    const ensureSettled = await Promise.allSettled(
      Array.from({ length: CONCURRENCY }, () => service.ensure({ name: ensureName }, operator)),
    );
    const ensureRows = ensureSettled
      .filter(
        (s): s is PromiseFulfilledResult<{ id: string; name: string; created: boolean }> =>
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
    const ensureId = toDbId([...ensureIds][0]!);
    const ensureAudit = await prisma.operationLog.count({
      where: { targetId: ensureId, action: LOG_ACTIONS.CUSTOMER_ENSURE },
    });
    check('ensure：审计恰好 1 条（建档与留痕同事务）', ensureAudit === 1, `实际 ${ensureAudit} 条`);
    await prisma.operationLog.deleteMany({ where: { targetId: ensureId } });
    await prisma.customer.deleteMany({ where: { id: ensureId } });

    const offName = `${name}_off`;
    const offRow = await prisma.customer.create({
      data: { name: offName, nameNorm: normalizeForDup(offName), status: CUSTOMER_STATUS.DISABLED, creatorId: user.id },
      select: { id: true },
    });
    let offErr: BizException | undefined;
    try {
      await service.ensure({ name: offName } as never, operator);
    } catch (e) {
      offErr = e as BizException;
    }
    const offDetails = offErr?.bizDetails as
      | { reason?: string; existing?: { id?: string; name?: string; status?: string } }
      | undefined;
    check(
      'ensure 撞停用档：details 带 reason + existing{id,name,status}',
      offErr?.bizCode === ERR.CUSTOMER.DISABLED &&
        offDetails?.reason === 'archive_disabled_conflict' &&
        offDetails?.existing?.id === String(offRow.id) &&
        offDetails?.existing?.status === CUSTOMER_STATUS.DISABLED,
      `${offErr?.bizCode} ${JSON.stringify(offDetails)}`,
    );
    await prisma.operationLog.deleteMany({ where: { targetId: offRow.id } });
    await prisma.customer.deleteMany({ where: { id: offRow.id } });

    const delVersion = afterDiff.version;
    const delSettled = await Promise.allSettled([
      service.delete({ id: String(customerId), version: delVersion } as never, operator),
      service.delete({ id: String(customerId), version: delVersion } as never, operator),
    ]);
    const delOk = delSettled.filter((s) => s.status === 'fulfilled').length;
    check('2 并发删除同 version：恰好 1 个成功', delOk === 1, `成功 ${delOk} 个`);
    const delFail = delSettled.find((s): s is PromiseRejectedResult => s.status === 'rejected');
    const delCode =
      delFail?.reason instanceof BizException ? delFail.reason.bizCode : String(delFail?.reason);
    check(
      '另一个是 CUSTOMER_NOT_FOUND / CUSTOMER_VERSION_CONFLICT（不是 500）',
      delCode === ERR.CUSTOMER.NOT_FOUND || delCode === ERR.CUSTOMER.VERSION_CONFLICT,
      delCode,
    );
    const gone = await prisma.customer.findUnique({ where: { id: customerId }, select: { id: true } });
    check('行已删除（没有「删了又复活」）', gone === null);
    const deletedId = customerId;
    await prisma.operationLog.deleteMany({ where: { targetId: deletedId } });
    customerId = null;

    const staleName = `${name}_stale`;
    const staleRow = await prisma.customer.create({
      data: { name: staleName, nameNorm: normalizeForDup(staleName), creatorId: user.id },
      select: { id: true },
    });
    let staleErr: BizException | undefined;
    try {
      await service.delete({ id: String(staleRow.id), version: 99 } as never, operator);
    } catch (e) {
      staleErr = e as BizException;
    }
    const staleDetails = staleErr?.bizDetails as
      | { currentVersion?: number; expectedVersion?: number }
      | undefined;
    check(
      '删除撞陈旧 version：details 带 currentVersion/expectedVersion',
      staleErr?.bizCode === ERR.CUSTOMER.VERSION_CONFLICT &&
        staleDetails?.currentVersion === 0 &&
        staleDetails?.expectedVersion === 99,
      `${staleErr?.bizCode} ${JSON.stringify(staleDetails)}`,
    );
    await prisma.operationLog.deleteMany({ where: { targetId: staleRow.id } });
    await prisma.customer.deleteMany({ where: { id: staleRow.id } });

    const fresh = async (suffix: string, extra: Record<string, unknown> = {}) => {
      const nm = `${name}_${suffix}_${Math.random().toString(36).slice(2, 8)}`;
      const created = await prisma.customer.create({
        data: { name: nm, nameNorm: normalizeForDup(nm), creatorId: user.id, ...extra },
        select: { id: true, version: true, name: true },
      });
      return created;
    };
    const sweep = async (ids: bigint[]) => {
      if (ids.length === 0) return;
      await prisma.operationLog.deleteMany({ where: { targetId: { in: ids } } });
      await prisma.customer.deleteMany({ where: { id: { in: ids } } });
    };
    const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

    const inUseNo = (suffix: string) => `__probe_del_${Date.now()}${suffix}`;
    const assertDeleteBlocked = async (
      label: string,
      target: { id: bigint; version: number },
      expectedReason: string,
    ) => {
      let blockedErr: BizException | undefined;
      try {
        await service.delete({ id: String(target.id), version: target.version } as never, operator);
      } catch (e) {
        blockedErr = e as BizException;
      }
      check(
        `${label}：CUSTOMER_IN_USE 且文案含「${expectedReason}」与「可改为停用」`,
        blockedErr?.bizCode === ERR.CUSTOMER.IN_USE &&
          blockedErr.message.includes(expectedReason) &&
          blockedErr.message.includes('可改为停用'),
        `${blockedErr?.bizCode} ${blockedErr?.message ?? ''}`,
      );
      const afterBlocked = await prisma.customer.findUniqueOrThrow({
        where: { id: target.id },
        select: { version: true },
      });
      check(
        `${label}：行仍在且 version 未推进`,
        afterBlocked.version === target.version,
        `version=${afterBlocked.version}`,
      );
      const blockedAudit = await prisma.operationLog.count({
        where: { targetId: target.id, action: LOG_ACTIONS.CUSTOMER_DELETE },
      });
      check(`${label}：被拦不留 CUSTOMER_DELETE 审计`, blockedAudit === 0, `实际 ${blockedAudit} 条`);
    };

    const refSale = await fresh('refsale');
    const refSaleOrder = await prisma.salesOrder.create({
      data: {
        orderNo: inUseNo('s'),
        customerId: refSale.id,
        totalAmount: 0,
        saleDate: parseDate('2026-11-24'),
        creatorId: user.id,
      },
      select: { id: true },
    });
    await assertDeleteBlocked('单删被销售单引用', refSale, '已有销售单');
    await prisma.salesOrder.delete({ where: { id: refSaleOrder.id } });
    const refSaleDeleted = await service.delete(
      { id: String(refSale.id), version: refSale.version } as never,
      operator,
    );
    check('去掉销售单引用后同 version 单删成功', refSaleDeleted.success === true);
    await prisma.operationLog.deleteMany({ where: { targetId: refSale.id } });

    const refRet = await fresh('refret');
    const refReturnOrder = await prisma.saleReturnOrder.create({
      data: {
        returnNo: inUseNo('r'),
        customerId: refRet.id,
        returnAmount: 0,
        returnDate: parseDate('2026-11-24'),
        operatorId: user.id,
      },
      select: { id: true },
    });
    await assertDeleteBlocked('单删被退货单引用', refRet, '已有退货单');
    await prisma.saleReturnOrder.delete({ where: { id: refReturnOrder.id } });
    const refRetDeleted = await service.delete(
      { id: String(refRet.id), version: refRet.version } as never,
      operator,
    );
    check('去掉退货单引用后同 version 单删成功', refRetDeleted.success === true);
    await prisma.operationLog.deleteMany({ where: { targetId: refRet.id } });

    const refBoth = await fresh('refboth');
    const bothSaleOrder = await prisma.salesOrder.create({
      data: {
        orderNo: inUseNo('b'),
        customerId: refBoth.id,
        totalAmount: 0,
        saleDate: parseDate('2026-11-24'),
        creatorId: user.id,
      },
      select: { id: true },
    });
    const bothReturnOrder = await prisma.saleReturnOrder.create({
      data: {
        returnNo: inUseNo('b'),
        customerId: refBoth.id,
        returnAmount: 0,
        returnDate: parseDate('2026-11-24'),
        operatorId: user.id,
      },
      select: { id: true },
    });
    await assertDeleteBlocked('单删双引用仍报销售单优先', refBoth, '已有销售单');
    await prisma.salesOrder.delete({ where: { id: bothSaleOrder.id } });
    await prisma.saleReturnOrder.delete({ where: { id: bothReturnOrder.id } });
    const refBothDeleted = await service.delete(
      { id: String(refBoth.id), version: refBoth.version } as never,
      operator,
    );
    check('双引用清空后同 version 单删成功', refBothDeleted.success === true);
    await prisma.operationLog.deleteMany({ where: { targetId: refBoth.id } });

    const expired = await fresh('expired', { remark: 'r0', phone: 'p0' });
    const expiredIds = [expired.id];
    let pendingExpired: Promise<{ ok: true } | { ok: false; code?: string }> | undefined;
    await prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM customers WHERE id = ${expired.id} FOR UPDATE`;
        pendingExpired = service
          .update({ id: String(expired.id), version: expired.version, phone: 'p1' } as never, operator)
          .then(
            () => ({ ok: true as const }),
            (e: unknown) => ({ ok: false as const, code: e instanceof BizException ? e.bizCode : String(e) }),
          );
        await sleep(400);
        await tx.$executeRaw`UPDATE customers SET version = version + 1, remark = 'r1' WHERE id = ${expired.id}`;
      },
      { timeout: 10_000 },
    );
    const expiredOutcome = await pendingExpired!;
    const expiredAfter = await prisma.customer.findUniqueOrThrow({
      where: { id: expired.id },
      select: { phone: true, remark: true, version: true },
    });
    check(
      'before 过期：补丁不覆盖他人改动，报 CUSTOMER_VERSION_CONFLICT',
      expiredOutcome?.ok === false && expiredOutcome.code === ERR.CUSTOMER.VERSION_CONFLICT,
      expiredOutcome?.ok === false ? String(expiredOutcome.code) : 'fulfilled',
    );
    check(
      'before 过期：原行 phone 未落库、他人 remark 在、version 只前进 1',
      expiredAfter.phone === 'p0' && expiredAfter.remark === 'r1' && expiredAfter.version === expired.version + 1,
      `phone=${expiredAfter.phone} remark=${expiredAfter.remark} version=${expiredAfter.version}`,
    );
    const expiredAudit = await prisma.operationLog.count({
      where: { targetId: expired.id, action: LOG_ACTIONS.CUSTOMER_UPDATE },
    });
    check('before 过期：冲突路径不留审计', expiredAudit === 0, `实际 ${expiredAudit} 条`);
    await sweep(expiredIds);

    const MIX_OPS = ['updPhone', 'updStatus', 'updNoop', 'stDisable', 'stEnable', 'del', 'bdel'] as const;
    type MixOp = (typeof MIX_OPS)[number];
    const OK_MIX_CODES = new Set<string>([ERR.CUSTOMER.VERSION_CONFLICT, ERR.CUSTOMER.NOT_FOUND]);
    const mixAnomalies: string[] = [];
    const mixTally: Record<string, number> = {};
    const firstMover: Record<string, number> = {};
    const MIX_ROUNDS = MIX_OPS.length * 4 + 6;
    for (let round = 0; round < MIX_ROUNDS; round += 1) {
      const favored: MixOp | null = round < MIX_OPS.length * 4 ? MIX_OPS[round % MIX_OPS.length]! : null;
      const row = await fresh(`mix${round}`, { contact: '甲' });
      const id = String(row.id);
      const ops: Record<MixOp, () => Promise<unknown>> = {
        updPhone: () => service.update({ id, version: row.version, phone: '13700000000' } as never, operator),
        updStatus: () =>
          service.update({ id, version: row.version, status: CUSTOMER_STATUS.DISABLED } as never, operator),
        updNoop: () => service.update({ id, version: row.version, contact: '甲' } as never, operator),
        stDisable: () =>
          service.batchStatus({ ids: [id], status: CUSTOMER_STATUS.DISABLED } as never, operator),
        stEnable: () => service.batchStatus({ ids: [id], status: CUSTOMER_STATUS.ENABLED } as never, operator),
        del: () => service.delete({ id, version: row.version } as never, operator),
        bdel: () => service.batchDelete({ ids: [id] } as never, operator),
      };
      const settled = await Promise.allSettled(
        MIX_OPS.map((op) => sleep(favored === null || op === favored ? 0 : 60 + Math.random() * 40).then(ops[op])),
      );
      const favoredIndex = favored === null ? -1 : MIX_OPS.indexOf(favored);
      if (favoredIndex >= 0) {
        const s = settled[favoredIndex]!;
        const key = `${favored}:${s.status === 'fulfilled' ? 'ok' : 'err'}`;
        firstMover[key] = (firstMover[key] ?? 0) + 1;
      }
      let bumps = 0;
      let updateWins = 0;
      let deletes = 0;
      settled.forEach((s, i) => {
        const op = MIX_OPS[i]!;
        const key = `${op}:${s.status === 'fulfilled' ? 'ok' : s.reason instanceof BizException ? s.reason.bizCode : 'other'}`;
        mixTally[key] = (mixTally[key] ?? 0) + 1;
        if (s.status === 'rejected') {
          const code = s.reason instanceof BizException ? s.reason.bizCode : `非业务异常:${String(s.reason)}`;
          if (!OK_MIX_CODES.has(code)) mixAnomalies.push(`r${round} ${op} → ${code}`);
          return;
        }
        const value = s.value as { version?: number; updated?: number; deleted?: number; skipped?: unknown[]; success?: boolean };
        if (op.startsWith('upd')) {
          if (value.version === row.version + 1) {
            bumps += 1;
            updateWins += 1;
          } else if (value.version !== row.version) {
            mixAnomalies.push(`r${round} ${op} version=${value.version}`);
          }
        } else if (op === 'stDisable' || op === 'stEnable') {
          if (value.updated === 1) bumps += 1;
          else if (value.updated !== 0) mixAnomalies.push(`r${round} ${op} updated=${value.updated}`);
        } else if (op === 'del') {
          if (value.success !== true) mixAnomalies.push(`r${round} del 未成功却 fulfilled`);
          deletes += 1;
        } else if (op === 'bdel') {
          if (value.deleted === 1) deletes += 1;
          else if (value.deleted !== 0) mixAnomalies.push(`r${round} bdel deleted=${value.deleted}`);
          if ((value.deleted ?? 0) + (value.skipped?.length ?? 0) !== 1) {
            mixAnomalies.push(`r${round} bdel 恒等式破`);
          }
        }
      });
      const after = await prisma.customer.findUnique({
        where: { id: row.id },
        select: { version: true },
      });
      if (deletes > 1) mixAnomalies.push(`r${round} 删除成功 ${deletes} 次`);
      if (deletes === 1) {
        if (after !== null) mixAnomalies.push(`r${round} 删了又复活`);
      } else if (after === null) {
        mixAnomalies.push(`r${round} 无人删成功但行消失`);
      } else if (after.version !== row.version + bumps) {
        mixAnomalies.push(`r${round} version=${after.version} 期望 ${row.version + bumps}`);
      }
      const audits = await prisma.operationLog.count({
        where: { targetId: row.id, action: LOG_ACTIONS.CUSTOMER_UPDATE },
      });
      if (audits !== updateWins) mixAnomalies.push(`r${round} 审计 ${audits} 条 vs update 成功 ${updateWins}`);
      await sweep([row.id]);
    }
    check(
      `七路同版本混跑 ${MIX_ROUNDS} 轮：无 500 / 无丢更新 / version 与审计守恒`,
      mixAnomalies.length === 0,
      mixAnomalies.slice(0, 5).join(' ; '),
    );
    const favoredTrials = Object.values(firstMover).reduce((sum, n) => sum + n, 0);
    const favoredWins = Object.entries(firstMover)
      .filter(([k]) => k.endsWith(':ok'))
      .reduce((sum, [, n]) => sum + n, 0);
    check(
      '七路混跑：先发者 0ms 优势生效（先发成功 ≥ 18 / 28）',
      favoredWins >= 18,
      `${favoredWins}/${favoredTrials} ${JSON.stringify(firstMover)}`,
    );
    console.log(`  混跑分布 = ${JSON.stringify(mixTally)}`);

    const auditFailRow = await fresh('auditfail', { remark: 'w0' });
    const brokenOpLog = new OperationLogService(prisma);
    brokenOpLog.log = async () => {
      throw new Error('模拟日志写失败');
    };
    const brokenService = new CustomerService(prisma, brokenOpLog);
    let auditFailErr: unknown;
    try {
      await brokenService.update(
        { id: String(auditFailRow.id), version: auditFailRow.version, remark: 'w1' } as never,
        operator,
      );
    } catch (e) {
      auditFailErr = e;
    }
    const auditFailAfter = await prisma.customer.findUniqueOrThrow({
      where: { id: auditFailRow.id },
      select: { remark: true, version: true },
    });
    check(
      '审计写失败：异常上抛（不被吞成假成功）',
      auditFailErr instanceof Error && auditFailErr.message === '模拟日志写失败',
      auditFailErr instanceof Error ? auditFailErr.message : String(auditFailErr),
    );
    check(
      '审计写失败：业务写随事务回滚（remark/version 原样）',
      auditFailAfter.remark === 'w0' && auditFailAfter.version === auditFailRow.version,
      `remark=${auditFailAfter.remark} version=${auditFailAfter.version}`,
    );
    const auditFailLogs = await prisma.operationLog.count({
      where: { targetId: auditFailRow.id, action: LOG_ACTIONS.CUSTOMER_UPDATE },
    });
    check('审计写失败：库中无残留审计', auditFailLogs === 0, `实际 ${auditFailLogs} 条`);
    await sweep([auditFailRow.id]);

    const dupName = `${name}_dup`;
    const createSettled = await Promise.allSettled(
      Array.from({ length: CONCURRENCY }, () => service.create({ name: dupName } as never, operator)),
    );
    const createOk = createSettled.filter((s) => s.status === 'fulfilled');
    const createBad = createSettled.filter((s): s is PromiseRejectedResult => s.status === 'rejected');
    check(
      `create 并发 ${CONCURRENCY} 次同名：恰好 1 个成功`,
      createOk.length === 1,
      `成功 ${createOk.length} 个`,
    );
    check(
      '其余全部 CUSTOMER_EXISTS（唯一索引兜底，不是 500）',
      createBad.length === CONCURRENCY - 1 &&
        createBad.every(
          (r) => r.reason instanceof BizException && r.reason.bizCode === ERR.CUSTOMER.EXISTS,
        ),
      createBad
        .slice(0, 3)
        .map((r) => (r.reason instanceof BizException ? r.reason.bizCode : String(r.reason)))
        .join(','),
    );
    const dupRows = await prisma.customer.findMany({ where: { name: dupName }, select: { id: true } });
    check('库里该名只有 1 行（没有建出重复档案）', dupRows.length === 1, `${dupRows.length} 行`);
    const dupId = dupRows[0]!.id;
    const dupAudit = await prisma.operationLog.count({
      where: { targetId: dupId, action: LOG_ACTIONS.CUSTOMER_CREATE },
    });
    check('create：审计恰好 1 条（建档与留痕同事务）', dupAudit === 1, `实际 ${dupAudit} 条`);
    await prisma.operationLog.deleteMany({ where: { targetId: dupId } });
    await prisma.customer.deleteMany({ where: { id: dupId } });

    const stName = `${name}_st`;
    const stRow = await prisma.customer.create({
      data: { name: stName, nameNorm: normalizeForDup(stName), creatorId: user.id },
      select: { id: true },
    });
    const stSettled = await Promise.allSettled(
      Array.from({ length: CONCURRENCY }, () =>
        service.batchStatus(
          { ids: [String(stRow.id)], status: CUSTOMER_STATUS.DISABLED } as never,
          operator,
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
    check('batchStatus 并发：合计只改到 1 行（其余已命中目标状态）', stUpdated === 1, `合计 updated=${stUpdated}`);
    const stAfter = await prisma.customer.findUniqueOrThrow({
      where: { id: stRow.id },
      select: { status: true, version: true },
    });
    check(
      'batchStatus：状态已切换且 version 只前进 1 步',
      stAfter.status === CUSTOMER_STATUS.DISABLED && stAfter.version === 1,
      `status=${stAfter.status} version=${stAfter.version}`,
    );
    await prisma.operationLog.deleteMany({ where: { targetId: stRow.id } });
    await prisma.customer.deleteMany({ where: { id: stRow.id } });

    const alName = `${name}_sk_already`;
    const alRow = await prisma.customer.create({
      data: { name: alName, nameNorm: normalizeForDup(alName), creatorId: user.id, status: CUSTOMER_STATUS.DISABLED },
      select: { id: true },
    });
    const mvName = `${name}_sk_move`;
    const mvRow = await prisma.customer.create({
      data: { name: mvName, nameNorm: normalizeForDup(mvName), creatorId: user.id },
      select: { id: true },
    });
    const missingId = '999999999';
    const skResult = await service.batchStatus(
      { ids: [String(mvRow.id), String(alRow.id), missingId], status: CUSTOMER_STATUS.DISABLED } as never,
      operator,
    );
    check('skipped：真改的只有 1 行', skResult.updated === 1, `updated=${skResult.updated}`);
    check(
      'skipped：已是目标状态的行→already',
      skResult.skipped.some((s) => s.id === String(alRow.id) && s.reason === 'already'),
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
    const skAudit = await prisma.operationLog.findFirst({
      where: {
        action: LOG_ACTIONS.CUSTOMER_BATCH_STATUS,
        detail: { path: ['ids'], array_contains: String(mvRow.id) },
      },
    });
    const skAuditDetail = skAudit?.detail as
      | { skipped?: Array<{ id: string; reason: string }> }
      | undefined;
    check(
      'batchStatus 审计：detail.skipped 记明细且与响应逐项一致',
      JSON.stringify(skAuditDetail?.skipped) === JSON.stringify(skResult.skipped),
      JSON.stringify(skAuditDetail?.skipped ?? null),
    );
    await prisma.operationLog.deleteMany({ where: { targetId: { in: [alRow.id, mvRow.id] } } });
    await prisma.customer.deleteMany({ where: { id: { in: [alRow.id, mvRow.id] } } });

    const bdIds: string[] = [];
    for (const suffix of ['bd1', 'bd2']) {
      const nm = `${name}_${suffix}`;
      const r = await prisma.customer.create({ data: { name: nm, nameNorm: normalizeForDup(nm), creatorId: user.id }, select: { id: true } });
      bdIds.push(String(r.id));
    }
    const bdSettled = await Promise.allSettled([
      service.batchDelete({ ids: bdIds } as never, operator),
      service.batchDelete({ ids: bdIds } as never, operator),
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
    const bdLeft = await prisma.customer.count({ where: { id: { in: bdIds.map((i) => toDbId(i)) } } });
    check('行确实都删掉了', bdLeft === 0, `剩 ${bdLeft} 行`);
    await prisma.operationLog.deleteMany({ where: { targetId: { in: bdIds.map((i) => toDbId(i)) } } });

    const raceOutcomes: string[] = [];
    const raceAnomalies: string[] = [];
    for (const [raceRound, favor] of (['none', 'order', 'delete'] as const).entries()) {
      const raceRow = await fresh(`bdrace${raceRound}`);
      const orderNo = inUseNo(`bd${raceRound}`);
      const doDelete = () =>
        service.batchDelete({ ids: [String(raceRow.id)] } as never, operator);
      const doOrder = () =>
        prisma.salesOrder.create({
          data: {
            orderNo,
            customerId: raceRow.id,
            totalAmount: 0,
            saleDate: parseDate('2026-11-24'),
            creatorId: user.id,
          },
          select: { id: true },
        });
      const raceSettled = await Promise.allSettled([
        favor === 'delete' ? sleep(30).then(doDelete) : doDelete(),
        favor === 'order' ? sleep(30).then(doOrder) : doOrder(),
      ]);
      let orderCreated = false;
      let deletedCount: number | null = null;
      for (const s of raceSettled) {
        if (s.status === 'fulfilled') {
          const v = s.value as { id?: unknown; deleted?: number };
          if ('id' in v) orderCreated = true;
          else deletedCount = v.deleted ?? -1;
        } else {
          const reason = s.reason as { code?: string; bizCode?: string };
          const expected =
            reason?.code === 'P2003' ||
            (s.reason instanceof BizException && s.reason.bizCode === ERR.CUSTOMER.IN_USE);
          if (!expected) raceAnomalies.push(`r${raceRound} 非预期异常 ${String(s.reason)}`);
        }
      }
      const custLeft = await prisma.customer.findUnique({
        where: { id: raceRow.id },
        select: { id: true },
      });
      const orderLeft = await prisma.salesOrder.findFirst({ where: { orderNo }, select: { id: true } });
      if (orderCreated && custLeft === null) {
        raceAnomalies.push(`r${raceRound} 单建成而客户被删（FK 被绕过）`);
      }
      if (deletedCount === 1 && (orderCreated || orderLeft !== null || custLeft !== null)) {
        raceAnomalies.push(`r${raceRound} 报删除成功却残留单据/客户`);
      }
      if (deletedCount === 0 && !orderCreated) {
        raceAnomalies.push(`r${raceRound} 报跳过却没有留下引用`);
      }
      if ((orderLeft !== null) !== orderCreated) {
        raceAnomalies.push(`r${raceRound} 单据落库与返回不一致`);
      }
      if ((custLeft !== null) !== orderCreated) {
        raceAnomalies.push(`r${raceRound} 客户存留与单据不一致`);
      }
      raceOutcomes.push(`r${raceRound}=${orderCreated ? 'order-first' : 'delete-first'}`);
      await prisma.salesOrder.deleteMany({ where: { orderNo } });
      await sweep([raceRow.id]);
    }
    check(
      'batchDelete × 并发开单交错：无 500 / 单与客户互斥存留 / 返回与库内一致',
      raceAnomalies.length === 0,
      raceAnomalies.slice(0, 5).join(' ; '),
    );
    console.log(`  info 批删×开单交错观测：${raceOutcomes.join(' ')}`);

    const pgIds: bigint[] = [];
    for (let i = 0; i < 30; i += 1) {
      const nm = `${name}_pg_${i}`;
      const r = await prisma.customer.create({ data: { name: nm, nameNorm: normalizeForDup(nm), creatorId: user.id }, select: { id: true } });
      pgIds.push(r.id);
    }
    let churning = true;
    const churn = (async () => {
      for (let round = 1; churning && round <= 300; round += 1) {
        const nm = `${name}_pg_tmp_${round}`;
        const rowC = await prisma.customer.create({ data: { name: nm, nameNorm: normalizeForDup(nm), creatorId: user.id }, select: { id: true } });
        await prisma.customer.delete({ where: { id: rowC.id } });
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
    await prisma.customer.deleteMany({ where: { id: { in: pgIds } } });

    const optionsBaseline = await prisma.customer.count();
    const optionsPrefix = `__probe_opt_${Date.now()}`;
    for (let i = 0; i < CUSTOMER_OPTIONS_LIMIT + 5; i += 1) {
      const nm = `${optionsPrefix}_${String(i).padStart(2, '0')}`;
      const rowB = await prisma.customer.create({
        data: {
          name: nm,
          nameNorm: normalizeForDup(nm),
          searchToken: buildCustomerSearchText({ name: nm, contact: null, phone: null }),
          creatorId: user.id,
        },
        select: { id: true },
      });
      probeIds.push(rowB.id);
    }
    const pinyinName = `选项拼音${Date.now()}`;
    const pinyinRow = await prisma.customer.create({
      data: {
        name: pinyinName,
        nameNorm: normalizeForDup(pinyinName),
        searchToken: buildCustomerSearchText({ name: pinyinName, contact: null, phone: null }),
        creatorId: user.id,
      },
      select: { id: true },
    });
    probeIds.push(pinyinRow.id);
    const percentName = `${optionsPrefix}%literal`;
    const percentRow = await prisma.customer.create({
      data: {
        name: percentName,
        nameNorm: normalizeForDup(percentName),
        searchToken: buildCustomerSearchText({ name: percentName, contact: null, phone: null }),
        creatorId: user.id,
      },
      select: { id: true },
    });
    probeIds.push(percentRow.id);

    const trimmed = await service.options({ keyword: optionsPrefix });
    check(
      `options 浏览面截到上限 ${CUSTOMER_OPTIONS_LIMIT} 条`,
      trimmed.list.length === CUSTOMER_OPTIONS_LIMIT,
      `实际 ${trimmed.list.length}`,
    );
    const oldestId = probeIds[0]!;
    check(
      '截断前提成立：最老临时客户不在浏览面前 50',
      !trimmed.list.some((c) => c.id === String(oldestId)),
    );
    const pinned = await service.options({
      keyword: optionsPrefix,
      selectedIds: [String(pinyinRow.id)],
    });
    check(
      'selectedIds 绕过关键字回填：不匹配前缀的已选客户仍返回',
      pinned.list.some((c) => c.id === String(pinyinRow.id)),
    );
    check('selectedIds 置顶：已选客户排在结果第一', pinned.list[0]?.id === String(pinyinRow.id));
    const limitBackfill = await service.options({
      keyword: optionsPrefix,
      selectedIds: [String(oldestId)],
    });
    check(
      'selectedIds 回填：不在前 50 的已选客户仍返回',
      limitBackfill.list.some((c) => c.id === String(oldestId)),
    );

    const pinyinKeyword = ['xuanxiang', 'pinyin'].join('');
    const pinyinHit = await service.options({ keyword: pinyinKeyword });
    check('拼音关键词命中 search_token', pinyinHit.list.some((c) => c.id === String(pinyinRow.id)));

    await prisma.customer.update({ where: { id: pinyinRow.id }, data: { status: CUSTOMER_STATUS.DISABLED } });
    const hidden = await service.options({ keyword: pinyinKeyword });
    check('停用后浏览面不再返回', !hidden.list.some((c) => c.id === String(pinyinRow.id)));
    const withDisabled = await service.options({ keyword: pinyinKeyword, includeDisabled: true });
    check('includeDisabled 放开停用项', withDisabled.list.some((c) => c.id === String(pinyinRow.id)));
    const backfilled = await service.options({
      keyword: pinyinKeyword,
      selectedIds: [String(pinyinRow.id)],
    });
    check('停用后 selectedIds 仍恒回填', backfilled.list.some((c) => c.id === String(pinyinRow.id)));
    const wildcard = await service.options({ keyword: '%' });
    check(
      '通配符已转义：% 只命中名字含 % 的行',
      wildcard.list.length === 1 && wildcard.list[0]?.id === String(percentRow.id),
      `实际 ${wildcard.list.length} 条`,
    );

    await prisma.customer.deleteMany({ where: { id: { in: probeIds } } });
    check('探针临时客户已清理，行数回到基线', (await prisma.customer.count()) === optionsBaseline);

    console.log(
      'probe:crud-customer PASS — 并发互斥 / 无丢失更新 / 改名竞速 name_norm 同步 / 审计同事务 / 空保存不写 / 改名撞名被唯一键拦下且 A 行原样 / ensure 只建一条 / 并发删除只成一次 / 单删被引用 IN_USE 分级（销售/退货/双引用销售优先，拦截不动 version 不留痕） / create 并发同名只建一行 / batchStatus 只推进一次且 skipped 分清 already·missing / batchDelete 只删一遍 / list 分页同快照 / options 截断·回填·置顶·停用·拼音·通配符转义 / before 过期不覆盖 / 七路混跑守恒 / 批删×并发开单交错互斥 / 审计失败整笔回滚 全部成立',
    );
  } finally {
    await prisma.salesOrder
      .deleteMany({ where: { orderNo: { startsWith: '__probe_del_' } } })
      .catch(() => undefined);
    await prisma.saleReturnOrder
      .deleteMany({ where: { returnNo: { startsWith: '__probe_del_' } } })
      .catch(() => undefined);
    if (customerId != null) {
      await prisma.operationLog.deleteMany({ where: { targetId: customerId } }).catch(() => undefined);
      await prisma.customer.deleteMany({ where: { id: customerId } }).catch(() => undefined);
    }
    if (probeIds.length > 0) {
      await prisma.customer.deleteMany({ where: { id: { in: probeIds } } }).catch(() => undefined);
    }
    await prisma.$disconnect().catch(() => undefined);
  }
}

main().catch((err) => {
  console.error('probe:crud-customer FAIL —', err instanceof Error ? err.message : err);
  process.exit(1);
});
