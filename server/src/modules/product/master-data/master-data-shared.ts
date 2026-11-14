
import { Prisma } from '../../../generated/prisma-client/client.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { ERR, UNIT_STATUS } from '@butler/api-contracts';
import { normalizeForDup } from '../../../common/utils/name-dup.js';

export type MasterDataRow = { id: bigint; name: string; status: string };

export type MasterDataDb = Pick<PrismaService, '$queryRaw'>;

export function masterDataNameQuery(name: string): Prisma.Sql {
  return Prisma.sql`
    SELECT id, name, status::text AS status FROM brands
    WHERE name_norm = ${normalizeForDup(name)}
    LIMIT 1
  `;
}

export async function findMasterDataByName(
  db: MasterDataDb,
  name: string,
): Promise<MasterDataRow | null> {
  const hits = await db.$queryRaw<MasterDataRow[]>(masterDataNameQuery(name));
  return hits[0] ?? null;
}

export function disabledMessage(label: string, name: string): string {
  return `${label}「${name}」已停用，请先在${label}管理中启用后再使用`;
}

export type ArchiveLockDb = { $queryRaw: Prisma.TransactionClient['$queryRaw'] };

export type ArchiveRefRow = { name: string; status: string };

const REFERENCE_TABLE = { brand: 'brands', unit: 'units' } as const;

export type ReferenceModel = keyof typeof REFERENCE_TABLE;

export function archiveRefQuery(model: ReferenceModel, id: bigint): Prisma.Sql {
  return Prisma.sql`
    SELECT name, status::text AS status FROM ${Prisma.raw(REFERENCE_TABLE[model])} WHERE id = ${id} FOR SHARE
  `;
}

export async function lockArchiveReference(
  db: ArchiveLockDb,
  model: ReferenceModel,
  id: bigint,
): Promise<ArchiveRefRow | null> {
  const rows = await db.$queryRaw<ArchiveRefRow[]>(archiveRefQuery(model, id));
  return rows[0] ?? null;
}

export const UNIT_REFERENCE_MISSING_MESSAGE = '所选单位不存在或已被删除，请重新选择';

export function assertUnitUsable(
  unit: ArchiveRefRow | null,
  opts: { retained?: boolean } = {},
): ArchiveRefRow {
  if (!unit) throw new BizException(ERR.PRODUCT.UNIT_NOT_FOUND, UNIT_REFERENCE_MISSING_MESSAGE);
  if (unit.status === UNIT_STATUS.DISABLED && opts.retained !== true) {
    throw new BizException(ERR.PRODUCT.UNIT_DISABLED, disabledMessage('单位', unit.name));
  }
  return unit;
}
