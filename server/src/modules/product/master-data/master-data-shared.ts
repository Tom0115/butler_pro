
import { Prisma } from '../../../generated/prisma-client/client.js';
import { escapeLikePattern } from '../../../common/utils/like-escape.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { BRAND_STATUS, ERR, UNIT_STATUS } from '@butler/api-contracts';
import { normalizeForDup } from '../../../common/utils/name-dup.js';
import { refineArchiveNameConflict } from '../../../common/crud/archive-name.js';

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
    WHERE name_norm = ${normalizeForDup(name)}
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
  return hits[0] ?? null;
}

export type ArchiveNameWhere = { name?: { contains: string; mode: 'insensitive' } };

export function archiveKeywordWhere(keyword?: string): ArchiveNameWhere {
  return keyword ? { name: { contains: escapeLikePattern(keyword), mode: 'insensitive' } } : {};
}

const MASTER_DATA_DISABLED = { brand: BRAND_STATUS.DISABLED, unit: UNIT_STATUS.DISABLED };

export function disabledMessage(label: string, name: string): string {
  return `${label}「${name}」已停用，请先在${label}管理中启用后再使用`;
}

export {
  disabledNameConflictMessage,
  type ArchiveNameConflictDetails,
} from '../../../common/crud/archive-name.js';

const MASTER_DATA_EXISTS = { brand: ERR.PRODUCT.BRAND_EXISTS, unit: ERR.PRODUCT.UNIT_EXISTS };

export async function refineNameConflict(
  db: MasterDataDb,
  model: 'brand' | 'unit',
  label: string,
  name: string,
  err: unknown,
  excludeId?: bigint,
): Promise<never> {

  return refineArchiveNameConflict({
    err,
    existsCode: MASTER_DATA_EXISTS[model],
    label,
    findByName: () => findMasterDataByName(db, model, name, excludeId),
    isDisabled: (row) => row.status === MASTER_DATA_DISABLED[model],
  });
}

export type UnitLockDb = { $queryRaw: Prisma.TransactionClient['$queryRaw'] };

export type UnitRefRow = { name: string; status: string };

export function unitRefQuery(unitId: bigint): Prisma.Sql {
  return Prisma.sql`
    SELECT name, status::text AS status FROM units WHERE id = ${unitId} FOR SHARE
  `;
}

export async function lockUnitReference(
  db: UnitLockDb,
  unitId: bigint,
): Promise<UnitRefRow | null> {
  const rows = await db.$queryRaw<UnitRefRow[]>(unitRefQuery(unitId));
  return rows[0] ?? null;
}

export const UNIT_REFERENCE_MISSING_MESSAGE = '所选单位不存在或已被删除，请重新选择';

export function assertUnitUsable(
  unit: UnitRefRow | null,
  opts: { retained?: boolean } = {},
): UnitRefRow {
  if (!unit) throw new BizException(ERR.PRODUCT.UNIT_NOT_FOUND, UNIT_REFERENCE_MISSING_MESSAGE);
  if (unit.status === UNIT_STATUS.DISABLED && opts.retained !== true) {
    throw new BizException(ERR.PRODUCT.UNIT_DISABLED, disabledMessage('单位', unit.name));
  }
  return unit;
}
