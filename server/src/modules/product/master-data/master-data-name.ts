
import { Prisma } from '../../../generated/prisma-client/client.js';
import { escapeLikePattern } from '../../../common/utils/like-escape.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { BRAND_STATUS, ERR, UNIT_STATUS, toCompareKey } from '@butler/api-contracts';


export type MasterDataRow = { id: bigint; name: string; status: string };


const MASTER_DATA_TABLE = { brand: 'brands', unit: 'units' } as const;


export type MasterDataDb = Pick<PrismaService, '$queryRaw'> & {
  brand: Pick<PrismaService['brand'], 'findMany'>;
  unit: Pick<PrismaService['unit'], 'findMany'>;
};


export function masterDataNameQuery(
  model: 'brand' | 'unit',
  name: string,
  excludeId?: bigint,
): Prisma.Sql {
  return Prisma.sql`
    SELECT id, name, status::text AS status FROM ${Prisma.raw(MASTER_DATA_TABLE[model])}
    WHERE lower(name) = lower(${name})
    ${excludeId != null ? Prisma.sql`AND id <> ${excludeId}` : Prisma.empty}
    LIMIT 1
  `;
}


export async function findMasterDataByName(
  db: MasterDataDb,
  model: 'brand' | 'unit',
  name: string,
  excludeId?: bigint,
): Promise<MasterDataRow | null> {
  const hits = await db.$queryRaw<MasterDataRow[]>(masterDataNameQuery(model, name, excludeId));
  const fast = hits[0];
  if (fast) return fast;

  const notSelf = excludeId != null ? { id: { not: excludeId } } : {};
  const select = { id: true, name: true, status: true } as const;
  const rows =
    model === 'brand'
      ? await db.brand.findMany({ where: notSelf, select })
      : await db.unit.findMany({ where: notSelf, select });
  const key = toCompareKey(name);
  return rows.find((r) => toCompareKey(r.name) === key) ?? null;
}


export type ArchiveNameWhere = { name?: { contains: string; mode: 'insensitive' } };

export function archiveKeywordWhere(keyword?: string): ArchiveNameWhere {
  return keyword ? { name: { contains: escapeLikePattern(keyword), mode: 'insensitive' } } : {};
}


const MASTER_DATA_DISABLED = { brand: BRAND_STATUS.DISABLED, unit: UNIT_STATUS.DISABLED };


export function disabledMessage(label: string, name: string): string {
  return `${label}「${name}」已停用，请先在${label}管理中启用后再使用`;
}


export function disabledNameConflictMessage(label: string, name: string): string {
  return `${label}「${name}」已存在但处于停用状态：在${label}管理中取消勾选「隐藏停用${label}」即可看到并启用它（启用后就是这条档案），或换一个名称`;
}


export type ArchiveNameConflictDetails = {
  reason: 'archive_disabled_conflict' | 'archive_name_taken';

  existing: { id: number; name: string; status: string } | null;
};


const MASTER_DATA_EXISTS = { brand: ERR.PRODUCT.BRAND_EXISTS, unit: ERR.PRODUCT.UNIT_EXISTS };


export async function refineNameConflict(
  db: MasterDataDb,
  model: 'brand' | 'unit',
  label: string,
  name: string,
  err: unknown,
  excludeId?: bigint,
): Promise<never> {

  if (err instanceof BizException && err.bizCode === MASTER_DATA_EXISTS[model]) {
    const dup = await findMasterDataByName(db, model, name, excludeId);
    const disabledDup = dup?.status === MASTER_DATA_DISABLED[model] ? dup : null;
    const details: ArchiveNameConflictDetails = {
      reason: disabledDup ? 'archive_disabled_conflict' : 'archive_name_taken',
      existing: dup ? { id: Number(dup.id), name: dup.name, status: dup.status } : null,
    };
    throw new BizException(
      MASTER_DATA_EXISTS[model],
      disabledDup ? disabledNameConflictMessage(label, disabledDup.name) : `${label}名称已存在`,
      details,
    );
  }
  throw err;
}
